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

/// <summary>One bookable fare from a supplier API, for the whole party (adults + children + infants).</summary>
public record SupplierFare(string FlightNumbers, string Airline, string AirlineCode, string From, string To, DateTime Date, string Depart, string Arrive,
    int ArrivalDayOffset, int DurationMin, int Stops, string? Via, string Cabin, string ClassCode, string FareName, string? Baggage, bool? Refundable,
    int? SeatsLeft, decimal PartyNet, string Currency, string FareId, string? FlightKey, string? SearchKey, string? Aircraft, string SegmentsText);

/// <summary>What is sealed into an offer id: enough to find the same fare again at booking time.</summary>
public record SupplierOfferSeal(int ConnectionId, int InventoryId, string From, string To, DateTime Date, int Adults, int Children, int Infants, string Cabin,
    string FlightNumbers, string Depart, string ClassCode, decimal PartyNet, string Currency, string FareId, string Summary, long Expires, int? BuyerId);

public class SupplierApiService(AppDbContext db, MarketService market, NotificationService notify, IHttpClientFactory http, IDataProtectionProvider protection,
    IMemoryCache cache, IWebHostEnvironment env, ILogger<SupplierApiService> log, IConfiguration config, IServiceProvider services)
{
    public const string SettingsKey = "supplierapi.settings";
    public const string OptionPrefix = "sapi:";
    public const string JcpTestUrl = "http://uatair.justclicknpay.com/airlinehost/AirAPIService.svc/JSONService/Air_Search";
    private IDataProtector Secrets => protection.CreateProtector("supplier-api-secrets");

    /// <summary>The login saved on one of the seller's connections (null = not found).</summary>
    public Task<string?> LoginOfAsync(int sellerId, int id) => db.SupplierConnections.AsNoTracking().Where(c => c.Id == id && c.SellerId == sellerId).Select(c => c.Login).FirstOrDefaultAsync();
    private IDataProtector Sealer => protection.CreateProtector("supplier-api-offers");

    // ---------------- Settings (admin) ----------------
    private List<SupplierApiTypeDto> DefaultTypes() =>
    [
        new("JCP", "JCP (JustClickNPay) flights", "Flights", true, null, JcpTestUrl,
            "Series and live fares. Sellers enter their own JCP user ID, password and registered IP. Booking through JCP is not integrated yet: every fare goes as an offline booking (you book it in your JCP account, then confirm).", CanBook: false),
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
        .. env.IsDevelopment() ? new List<SupplierApiTypeDto> { new("SIMULATED", "Simulated series fares (testing)", "Flights", true, null, null, "Test servers only: JCP-style fares, no network.", CanBook: true) } : [],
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
        if (name.Length == 0) throw new AppException("Give the connection a name (e.g. \"My JCP series fares\").");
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
        var from = FlightService.Code(r.From) ?? "DEL"; var to = FlightService.Code(r.To) ?? "BOM";
        var date = (r.Date ?? DateTime.UtcNow.Date.AddDays(14)).Date;
        var (fares, error) = await FetchAsync(c, type, s.CacheMinutes, from, to, date, 1, 0, 0, "Economy", useCache: false);
        await RecordAsync(c.Id, error);
        await db.SaveChangesAsync();
        if (error != null) return new SupplierTestDto(false, error, 0, null, null, []);
        {
            return new SupplierTestDto(true, fares.Count == 0 ? $"Connected. No fares for {from} → {to} on {date:dd MMM yyyy}." : $"Connected: {fares.Count} fare(s) for {from} → {to} on {date:dd MMM yyyy}.",
                fares.Select(f => f.FlightNumbers).Distinct().Count(), fares.Count == 0 ? null : fares.Min(f => f.PartyNet), fares.FirstOrDefault()?.Currency,
                fares.OrderBy(f => f.PartyNet).Take(5).Select(f => $"{f.AirlineCode} {f.FlightNumbers} {f.Depart}–{f.Arrive} · {f.FareName} · {f.Currency} {f.PartyNet:N0}").ToList());
        }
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

    // ---------------- Flight search ----------------
    private record Usable(SupplierConnection C, SupplierApiTypeDto Type, Inventory Inv);

    /// <summary>Connections that can serve fares right now (admin switches, plan, blocks, seller's own switch).</summary>
    private async Task<List<Usable>> UsableAsync(SupplierApiSettingsDto s, int? connectionId = null)
    {
        if (!s.Enabled) return [];
        var min = Enum.Parse<PlanTier>(s.MinPlan);
        var q = db.SupplierConnections.AsNoTracking().Include(c => c.Seller)
            .Where(c => !c.Deleted && c.Active && !c.AdminSuspended && c.Seller.Status == AccountStatus.Active && c.Seller.Plan >= min);
        if (connectionId != null) q = q.Where(c => c.Id == connectionId);
        var rows = await q.ToListAsync();
        var invIds = rows.Select(r => r.InventoryId).ToList();
        var invs = await db.Inventories.AsNoTracking().Where(i => invIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id);
        return rows.Where(c => !s.BlockedAgencyIds.Contains(c.SellerId) && invs.ContainsKey(c.InventoryId))
            .Select(c => (c, t: s.Types.FirstOrDefault(t => t.Code == c.Type && t.Enabled && t.Product == "Flights"))) // flight search: flight APIs only (not Airssist)
            .Where(x => x.t != null && (x.c.Type == "SIMULATED" ? env.IsDevelopment() : Url(x.t, x.c) != null))
            .Select(x => new Usable(x.c, x.t!, invs[x.c.InventoryId])).ToList();
    }

    /// <summary>
    /// Live API fares for an agent's flight search leg, priced at the agent's level with each seller: handshake buyers get the
    /// handshake price (instant on credit when the seller chose Instant); other agents see Open connections at the Open price.
    /// </summary>
    public async Task<List<(FlightSegmentDto Seg, FlightOfferDto Offer)>> FlightOffersAsync(int viewerId, string from, string to, DateTime date,
        int adults, int children, int infants, string cabin, bool hidePrice)
    {
        var res = new List<(FlightSegmentDto, FlightOfferDto)>();
        try
        {
            var s = await SettingsAsync();
            if (!s.Enabled || s.BlockedAgencyIds.Contains(viewerId)) return res;
            var all = await UsableAsync(s);
            if (all.Count == 0) return res;
            var conns = await market.ConnectionsAsBuyer(viewerId);
            var seats = adults + children;
            var visible = all.Select(u =>
            {
                var hs = conns.GetValueOrDefault(u.C.SellerId);
                var own = u.C.SellerId == viewerId;
                var accepted = hs?.Status == ConnectionStatus.Accepted ? hs : null;
                if (hs?.Status == ConnectionStatus.Blocked) return null;
                if (!own && accepted == null && u.C.Audience != SupplierApiAudience.Open) return null;
                return new { U = u, Accepted = accepted, Own = own };
            }).Where(x => x != null).ToList();
            if (visible.Count == 0) return res;

            // Look-to-book: a daily cap on searches that reach supplier APIs (lower for agents without a handshake).
            var handshakeOnly = visible.All(v => v!.Own || v.Accepted != null);
            var cap = handshakeOnly ? s.HandshakeDailySearches : s.OpenDailySearches;
            var key = $"sapi:looks:{viewerId}:{DateTime.UtcNow:yyyyMMdd}";
            var used = cache.GetOrCreate(key, e => { e.AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(25); return new int[1]; })!;
            if (cap > 0 && Interlocked.Increment(ref used[0]) > cap)
            {
                // Over the cap: handshake fares still show if the cap that applies to them allows it.
                if (handshakeOnly || used[0] > s.HandshakeDailySearches) return res;
                visible = visible.Where(v => v!.Own || v.Accepted != null).ToList();
            }

            var tasks = visible.Select(async v =>
            {
                var (fares, error) = await FetchAsync(v!.U.C, v.U.Type, s.CacheMinutes, from, to, date, adults, children, infants, cabin, useCache: true);
                return (v, fares, error);
            }).ToList();
            var results = await Task.WhenAll(tasks);
            foreach (var r in results) await RecordAsync(r.v!.U.C.Id, r.error, r.fares.Count > 0 || r.error != null);
            foreach (var (v, fares, _) in results)
            {
                var tier = MarketService.TierFor(v!.Accepted, v.Own);
                var offline = !v.U.Type.CanBook; // booking not integrated: the seller books it in their own account, then confirms
                var instant = !offline && (v.Own || (v.Accepted != null && v.U.C.Mode == SupplierApiMode.Instant));
                var how = instant ? "Online" : offline ? "Offline" : "Request";
                foreach (var f in fares)
                {
                    var unitNet = Math.Round(f.PartyNet / Math.Max(1, seats), 2);
                    var unit = MarketService.UnitPrice(v.U.Inv, tier, v.Accepted, unitNet);
                    var seal = new SupplierOfferSeal(v.U.C.Id, v.U.Inv.Id, from, to, date, adults, children, infants, cabin, f.FlightNumbers, f.Depart, f.ClassCode,
                        f.PartyNet, f.Currency, f.FareId, Summary(f, v.U.C, adults, children, infants), DateTimeOffset.UtcNow.AddMinutes(30).ToUnixTimeSeconds(), viewerId);
                    var seg = new FlightSegmentDto(f.Airline, f.AirlineCode, $"{f.AirlineCode} {f.FlightNumbers.Split(',')[0]}", f.Aircraft, f.From, f.To, null, null, date,
                        f.Depart, f.Arrive, f.ArrivalDayOffset, f.DurationMin, f.Stops == 0 ? "Non-stop" : f.Stops == 1 ? $"1 stop{(f.Via != null ? $" ({f.Via})" : "")}" : $"{f.Stops} stops");
                    var offer = new FlightOfferDto(OptionPrefix + Sealer.Protect(JsonSerializer.Serialize(seal)), "Seller", v.U.C.Seller.AgencyName, v.U.C.SellerId,
                        hidePrice ? null : unit, hidePrice ? null : unit * seats, f.Currency, how, instant, $"{f.FareName} · Live fare · {(instant ? "Online" : offline ? "Seller confirms" : "Request")}",
                        f.Baggage, f.Refundable == null ? null : f.Refundable.Value ? "Refundable" : "Non-refundable", f.FareName, f.Cabin, f.SeatsLeft,
                        v.Accepted?.CreditAvailable, v.Own ? MarketService.AccessState.Own : v.Accepted != null ? MarketService.AccessState.Connected : MarketService.AccessState.None, v.U.Inv.Id);
                    res.Add((seg, offer));
                }
            }
            await db.SaveChangesAsync();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // A broken supplier API must never break the rest of the search.
            log.LogWarning(ex, "Supplier API offers failed for {From}-{To}", from, to);
        }
        return res;
    }

    private static string Summary(SupplierFare f, SupplierConnection c, int adults, int children, int infants) =>
        $"{f.Airline} {f.FlightNumbers} · {f.From} → {f.To} · {f.Date:dd MMM yyyy} {f.Depart}–{f.Arrive}{(f.ArrivalDayOffset > 0 ? $" (+{f.ArrivalDayOffset})" : "")}"
        + $" · {f.SegmentsText} · {f.FareName} ({f.ClassCode}){(f.Baggage != null ? $" · {f.Baggage}" : "")}{(f.Refundable == true ? " · refundable" : f.Refundable == false ? " · non-refundable" : "")}"
        + $" · {adults} adult(s){(children > 0 ? $", {children} child(ren)" : "")}{(infants > 0 ? $", {infants} infant(s)" : "")}"
        + $" · Supplier API: {c.Type} \"{c.Name}\" · fare id {f.FareId}{(f.SearchKey != null ? " · book it in your own " + c.Type + " account, then add the PNR" : "")}";

    private void Forget(int connectionId) => cache.Remove($"sapi:gen:{connectionId}");
    private int Generation(int connectionId) => cache.GetOrCreate($"sapi:gen:{connectionId}", e => Random.Shared.Next())!;

    /// <summary>
    /// One search on one connection, cached per connection, route, date and passengers. Uses no database (safe to run in parallel);
    /// returns the error text instead of throwing, so one broken supplier never breaks the others.
    /// </summary>
    private async Task<(List<SupplierFare> Fares, string? Error)> FetchAsync(SupplierConnection c, SupplierApiTypeDto type, int cacheMinutes, string from, string to, DateTime date,
        int adults, int children, int infants, string cabin, bool useCache)
    {
        var key = $"sapi:res:{c.Id}:{Generation(c.Id)}:{from}{to}:{date:yyyyMMdd}:{adults}-{children}-{infants}:{cabin}";
        if (useCache && cacheMinutes > 0 && cache.TryGetValue(key, out List<SupplierFare>? hit) && hit != null) return (hit, null);
        try
        {
            var fares = c.Type switch
            {
                "JCP" => await JcpSearchAsync(c, Url(type, c) ?? throw new AppException($"No {c.Environment.ToLowerInvariant()} address is set for {c.Type} yet."), from, to, date, adults, children, infants, cabin),
                "SIMULATED" when env.IsDevelopment() => Jcp.Parse(Jcp.Simulate(from, to, date, adults, children, infants), date, from, to, adults, children, infants),
                _ => throw new AppException("This API type is not available."),
            };
            if (!string.IsNullOrWhiteSpace(c.Airlines))
            {
                var only = c.Airlines.Split(',').ToHashSet(StringComparer.OrdinalIgnoreCase);
                fares = fares.Where(f => only.Contains(f.AirlineCode)).ToList();
            }
            if (cacheMinutes > 0) cache.Set(key, fares, TimeSpan.FromMinutes(cacheMinutes));
            return (fares, null);
        }
        catch (AppException ex) { return ([], ex.Message); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Supplier API {Id} search failed", c.Id);
            return ([], "The supplier's answer could not be read.");
        }
    }

    /// <summary>Counts the search and keeps the last error on the connection (saved by the caller).</summary>
    private async Task RecordAsync(int connectionId, string? error, bool searched = true)
    {
        if (!searched) return;
        var c = await db.SupplierConnections.FirstOrDefaultAsync(x => x.Id == connectionId);
        if (c == null) return;
        c.LastSearchAt = DateTime.UtcNow; c.Searches++;
        if (error != null) { c.LastError = error[..Math.Min(error.Length, 400)]; c.LastErrorAt = DateTime.UtcNow; }
        else if (c.LastError != null && c.LastErrorAt < DateTime.UtcNow.AddMinutes(-5)) c.LastError = null;
    }

    // ---------------- JCP ----------------
    private async Task<List<SupplierFare>> JcpSearchAsync(SupplierConnection c, string url, string from, string to, DateTime date, int adults, int children, int infants, string cabin)
    {
        if (!string.Equals(cabin, "Economy", StringComparison.OrdinalIgnoreCase)) return []; // JCP class codes for other cabins: not confirmed yet
        string secret;
        try { secret = Secrets.Unprotect(c.SecretEncrypted ?? ""); }
        catch { throw new AppException("The saved password can't be read. Enter it again on the connection."); }
        var domestic = Places.Find(from)?.Country == "India" && Places.Find(to)?.Country == "India";
        var body = new JsonObject
        {
            ["Auth_Header"] = new JsonObject { ["UserId"] = c.Login, ["Password"] = secret, ["IP_Address"] = c.IpAddress ?? "", ["Request_Id"] = RequestId(), ["IMEI_Number"] = "" },
            ["Travel_Type"] = domestic ? 0 : 1,
            ["Booking_Type"] = 0,
            ["TripInfo"] = new JsonArray(new JsonObject { ["Origin"] = from, ["Destination"] = to, ["TravelDate"] = date.ToString("MM/dd/yyyy", CultureInfo.InvariantCulture), ["Trip_Id"] = 0 }),
            ["Adult_Count"] = adults.ToString(CultureInfo.InvariantCulture), ["Child_Count"] = children.ToString(CultureInfo.InvariantCulture), ["Infant_Count"] = infants.ToString(CultureInfo.InvariantCulture),
            ["Class_Of_Travel"] = "0",
            ["InventoryType"] = c.InventoryType,
            ["Filtered_Airline"] = new JsonArray(new JsonObject { ["Airline_Code"] = "" }),
        };
        using var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        HttpResponseMessage resp;
        try { resp = await http.CreateClient("supplierapi").SendAsync(req); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { throw new AppException("JCP did not answer. Try again in a minute."); }
        using (resp)
        {
            var text = await resp.Content.ReadAsStringAsync();
            if (!resp.IsSuccessStatusCode) throw new AppException($"JCP answered {(int)resp.StatusCode}.");
            JsonElement root;
            try { root = JsonDocument.Parse(text).RootElement; }
            catch (JsonException) { throw new AppException("JCP sent an answer that isn't JSON."); }
            if (root.TryGetProperty("Response_Header", out var h) && Str(h, "Error_Code") is { } code && code != "0000")
            {
                var inner = Str(h, "Error_InnerException")?.Trim();
                throw new AppException($"JCP: {Str(h, "Error_Desc")}{(string.IsNullOrWhiteSpace(inner) ? "" : $" ({inner[..Math.Min(inner.Length, 160)]})")}");
            }
            return Jcp.Parse(root, date, from, to, adults, children, infants);
        }
    }

    private static string RequestId() => string.Concat(Enumerable.Range(0, 14).Select(_ => (char)('0' + Random.Shared.Next(10))));
    internal static string? Str(JsonElement e, string p) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(p, out var v) ? v.ValueKind switch
    {
        JsonValueKind.String => v.GetString(), JsonValueKind.Number => v.GetRawText(), JsonValueKind.True => "true", JsonValueKind.False => "false", _ => null,
    } : null;

    // ---------------- Booking ----------------
    /// <summary>Opens an offer id (sealed by this server; nobody can change the price in it).</summary>
    public SupplierOfferSeal? Open(string? optionId)
    {
        if (optionId == null || !optionId.StartsWith(OptionPrefix)) return null;
        try { return JsonSerializer.Deserialize<SupplierOfferSeal>(Sealer.Unprotect(optionId[OptionPrefix.Length..])); }
        catch { throw new AppException("This fare has expired. Please search again."); }
    }

    /// <summary>MarketService: the API fare as the seller's own cost per seat, with what the seller needs to ticket it.</summary>
    public (decimal UnitNet, string Summary, DateTime Date)? Fare(string? optionId, Inventory stock, int quantity)
    {
        if (stock.SupplierConnectionId == null) return null;
        if (stock.Category == InventoryCategory.AirportService) throw new AppException("Book live airport services from Search → Airport services.");
        if (stock.Category == InventoryCategory.Event) throw new AppException("Book live sports tickets from Search → Events.");
        var seal = Open(optionId) ?? throw new AppException("Book live fares from the flight search.");
        if (seal.InventoryId != stock.Id) throw new AppException("This fare belongs to another listing. Please search again.");
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > seal.Expires) throw new AppException("This fare has expired. Please search again.");
        if (quantity != seal.Adults + seal.Children) throw new AppException("The number of passengers changed. Please search again.");
        return (Math.Round(seal.PartyNet / Math.Max(1, quantity), 2), seal.Summary, seal.Date);
    }

    /// <summary>MarketService: may this buyer book on the hidden listing (handshake buyer, or any agent when the seller opened it)?</summary>
    public async Task<bool> CanBookAsync(string? optionId, Inventory inv, int buyerId)
    {
        if (inv.SupplierConnectionId == null || Open(optionId) is not { } seal || seal.BuyerId != buyerId) return false;
        var s = await SettingsAsync();
        if (s.BlockedAgencyIds.Contains(buyerId)) return false;
        var u = (await UsableAsync(s, inv.SupplierConnectionId)).FirstOrDefault();
        if (u == null) return false;
        var hs = await db.Connections.AsNoTracking().FirstOrDefaultAsync(c => c.BuyerId == buyerId && c.SellerId == inv.SellerId);
        if (hs?.Status == ConnectionStatus.Blocked) return false;
        return hs?.Status == ConnectionStatus.Accepted || u.C.Audience == SupplierApiAudience.Open;
    }

    /// <summary>
    /// Flight booking: checks the fare live with the supplier just before booking (same flight and fare class). A small rise within the
    /// admin's tolerance is accepted at the new price; a bigger one asks the buyer to search again. Returns the fresh offer id.
    /// </summary>
    public async Task<(Inventory Inv, string OptionId, SupplierOfferSeal Seal)> RecheckAsync(string offerId, int buyerId, int adults, int children, int infants)
    {
        var seal = Open(offerId) ?? throw new AppException("Unknown fare. Please search again.");
        if (seal.BuyerId != buyerId) throw new AppException("This fare was found by another agency. Please search again.", 403);
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > seal.Expires) throw new AppException("This fare has expired. Please search again.");
        if (seal.Adults != adults || seal.Children != children || seal.Infants != infants) throw new AppException("The number of passengers changed. Please search again.");
        var s = await SettingsAsync();
        var u = (await UsableAsync(s, seal.ConnectionId)).FirstOrDefault() ?? throw new AppException("These live fares are not available right now.");
        var inv = await db.Inventories.FirstAsync(i => i.Id == u.Inv.Id);
        if (!u.Type.CanBook && inv.BookingMode != BookingMode.Offline) { inv.BookingMode = BookingMode.Offline; await db.SaveChangesAsync(); }
        if (!await CanBookAsync(offerId, inv, buyerId)) throw new AppException("These live fares are not open to your agency.", 403);
        var (fares, error) = await FetchAsync(u.C, u.Type, s.CacheMinutes, seal.From, seal.To, seal.Date, adults, children, infants, seal.Cabin, useCache: false);
        await RecordAsync(u.C.Id, error);
        await db.SaveChangesAsync();
        if (error != null) throw new AppException($"The fare could not be checked with the supplier: {error}");
        var same = fares.Where(f => f.FlightNumbers == seal.FlightNumbers && f.Depart == seal.Depart).ToList();
        if (same.Count == 0) throw new AppException("This flight is no longer offered by the supplier. Please search again.");
        var fare = same.Where(f => f.ClassCode == seal.ClassCode).OrderBy(f => f.PartyNet).FirstOrDefault()
                   ?? throw new AppException("This fare class has sold out. Please search again for the other fares on this flight.");
        if (fare.PartyNet > seal.PartyNet * (1 + s.PriceRiseTolerancePercent / 100m) + 0.5m)
            throw new AppException($"The fare went up from {seal.Currency} {seal.PartyNet:N0} to {fare.Currency} {fare.PartyNet:N0} (all passengers). Search again to book at the new fare.");
        var fresh = seal with { PartyNet = fare.PartyNet, FareId = fare.FareId, Summary = Summary(fare, u.C, adults, children, infants), Expires = DateTimeOffset.UtcNow.AddMinutes(15).ToUnixTimeSeconds() };
        return (inv, OptionPrefix + Sealer.Protect(JsonSerializer.Serialize(fresh)), fresh);
    }
}

/// <summary>JCP (JustClickNPay) Air_Search answers → fares. Also builds JCP-shaped answers for the test servers' simulated supplier.</summary>
public static class Jcp
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    /// <summary>The usual airline names, so filters don't show "Indigo" and "IndiGo" side by side.</summary>
    private static readonly Dictionary<string, string> AirlineNames = new(StringComparer.OrdinalIgnoreCase)
    {
        ["6E"] = "IndiGo", ["AI"] = "Air India", ["IX"] = "Air India Express", ["QP"] = "Akasa Air", ["SG"] = "SpiceJet", ["9I"] = "Alliance Air", ["UK"] = "Vistara",
        ["EK"] = "Emirates", ["FZ"] = "flydubai", ["EY"] = "Etihad", ["G9"] = "Air Arabia", ["QR"] = "Qatar Airways", ["SQ"] = "Singapore Airlines", ["TG"] = "Thai Airways",
        ["WY"] = "Oman Air", ["GF"] = "Gulf Air", ["SV"] = "Saudia", ["MH"] = "Malaysia Airlines", ["AK"] = "AirAsia", ["TR"] = "Scoot", ["UL"] = "SriLankan Airlines",
    };

    public static List<SupplierFare> Parse(JsonElement root, DateTime date, string from, string to, int adults, int children, int infants)
    {
        var list = new List<SupplierFare>();
        var searchKey = SupplierApiService.Str(root, "Search_Key");
        if (!root.TryGetProperty("TripDetails", out var trips) || trips.ValueKind != JsonValueKind.Array) return list;
        foreach (var trip in trips.EnumerateArray())
        {
            if (!trip.TryGetProperty("Flights", out var flights) || flights.ValueKind != JsonValueKind.Array) continue;
            foreach (var fl in flights.EnumerateArray())
            {
                if (!fl.TryGetProperty("Segments", out var segsEl) || segsEl.ValueKind != JsonValueKind.Array || segsEl.GetArrayLength() == 0) continue;
                var segs = segsEl.EnumerateArray().ToList();
                var first = segs[0]; var last = segs[^1];
                if (!TryTime(SupplierApiService.Str(first, "Departure_DateTime"), out var dep) || !TryTime(SupplierApiService.Str(last, "Arrival_DateTime"), out var arr)) continue;
                if (dep.Date != date.Date) continue;
                var code = SupplierApiService.Str(first, "Airline_Code") ?? SupplierApiService.Str(fl, "Airline_Code") ?? "";
                var numbers = string.Join(",", segs.Select(x => SupplierApiService.Str(x, "Flight_Number") ?? ""));
                var minutes = 0;
                for (var k = 0; k < segs.Count; k++)
                {
                    minutes += Duration(SupplierApiService.Str(segs[k], "Duration"));
                    if (k > 0 && TryTime(SupplierApiService.Str(segs[k - 1], "Arrival_DateTime"), out var a) && TryTime(SupplierApiService.Str(segs[k], "Departure_DateTime"), out var d))
                        minutes += (int)Math.Max(0, (d - a).TotalMinutes); // layover, same local clock at the connecting airport
                }
                var via = segs.Count > 1 ? string.Join(", ", segs.Skip(1).Select(x => SupplierApiService.Str(x, "Origin"))) : null;
                var segText = string.Join(" / ", segs.Select(x => $"{SupplierApiService.Str(x, "Airline_Code")} {SupplierApiService.Str(x, "Flight_Number")} {SupplierApiService.Str(x, "Origin")}-{SupplierApiService.Str(x, "Destination")} {SupplierApiService.Str(x, "Departure_DateTime")?[11..]}"
                    + (SupplierApiService.Str(x, "Origin_Terminal") is { Length: > 0 } t ? $" T{t}" : "")));
                if (!fl.TryGetProperty("Fares", out var fares) || fares.ValueKind != JsonValueKind.Array) continue;
                foreach (var fa in fares.EnumerateArray())
                {
                    if (!fa.TryGetProperty("FareDetails", out var details) || details.ValueKind != JsonValueKind.Array) continue;
                    decimal total = 0; JsonElement? adult = null;
                    foreach (var fd in details.EnumerateArray())
                    {
                        // FareDetails: one entry per passenger type (0 adult, 1 child, 2 infant) with the price for one passenger.
                        if (Num(fd, "Total_Amount") is { } per) total += per * Count(fd);
                        if (SupplierApiService.Str(fd, "PAX_Type") == "0") adult = fd;
                    }
                    if (total <= 0 || adult == null) continue;
                    var ad = adult.Value;
                    var cls = ad.TryGetProperty("FareClasses", out var fc) && fc.ValueKind == JsonValueKind.Array && fc.GetArrayLength() > 0 ? fc[0] : default;
                    string? bag = null;
                    if (ad.TryGetProperty("Free_Baggage", out var fb) && fb.ValueKind == JsonValueKind.Object)
                        bag = string.Join(" + ", new[] { SupplierApiService.Str(fb, "Check_In_Baggage") is { Length: > 0 } ci ? $"{ci} check-in" : null,
                            SupplierApiService.Str(fb, "Hand_Baggage") is { Length: > 0 } hb ? $"{hb} cabin" : null }.Where(x => x != null)) is { Length: > 0 } b ? b : null;
                    int? seatsLeft = Num(fa, "Seats_Available") is { } sv && sv >= 0 && sv < 10000 ? (int)sv : null;
                    bool? refundable = fa.TryGetProperty("Refundable", out var rf) && rf.ValueKind is JsonValueKind.True or JsonValueKind.False ? rf.GetBoolean() : null;
                    list.Add(new SupplierFare(numbers, AirlineNames.GetValueOrDefault(code) ?? Title(SupplierApiService.Str(first, "Airline_Name")) ?? code, code, from, to, date,
                        dep.ToString("HH:mm", Inv), arr.ToString("HH:mm", Inv), (arr.Date - dep.Date).Days, minutes, segs.Count - 1, via,
                        Title(cls.ValueKind == JsonValueKind.Object ? SupplierApiService.Str(cls, "CabinClass") : null) ?? "Economy",
                        cls.ValueKind == JsonValueKind.Object ? SupplierApiService.Str(cls, "Class_Code") ?? "" : "",
                        Title(cls.ValueKind == JsonValueKind.Object ? SupplierApiService.Str(cls, "Class_Desc") : null) ?? "Fare",
                        bag, refundable, seatsLeft, Math.Round(total, 2), SupplierApiService.Str(ad, "Currency_Code") ?? "INR",
                        SupplierApiService.Str(fa, "Fare_Id") ?? "", SupplierApiService.Str(fl, "Flight_Key"), searchKey, SupplierApiService.Str(first, "Aircraft_Type"), segText));
                }
            }
        }
        return list;

        // FareDetails holds the price for one passenger of each type; the party size comes from the search.
        int Count(JsonElement fd) => SupplierApiService.Str(fd, "PAX_Type") switch { "1" => children, "2" => infants, _ => adults };
    }

    public static List<SupplierFare> Parse(string json, DateTime date, string from, string to, int adults, int children, int infants) =>
        Parse(JsonDocument.Parse(json).RootElement, date, from, to, adults, children, infants);

    /// <summary>JCP sends some numbers as text ("9") and some as numbers: read either.</summary>
    private static decimal? Num(JsonElement e, string p) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(p, out var v) ? v.ValueKind switch
        {
            JsonValueKind.Number => v.TryGetDecimal(out var d) ? d : null,
            JsonValueKind.String => decimal.TryParse(v.GetString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var d) ? d : null,
            _ => null,
        } : null;

    private static string? Title(string? s) => string.IsNullOrWhiteSpace(s) ? null : CultureInfo.InvariantCulture.TextInfo.ToTitleCase(s.Trim().ToLowerInvariant());
    private static bool TryTime(string? s, out DateTime t) => DateTime.TryParseExact(s, "MM/dd/yyyy HH:mm", Inv, DateTimeStyles.None, out t);
    private static int Duration(string? s) => TimeSpan.TryParseExact(s, @"hh\:mm", Inv, out var t) ? (int)t.TotalMinutes : 0;

    // ---------------- Simulated supplier (test servers) ----------------
    private static readonly (string Code, string Name, string Aircraft)[] SimAirlines = [("6E", "Indigo", "321"), ("AI", "Air India", "32N"), ("QP", "Akasa Air", "7M8"), ("SG", "SpiceJet", "737")];

    /// <summary>A JCP-shaped answer with steady fares per route and date: two series fares and a regular one per flight.</summary>
    public static string Simulate(string from, string to, DateTime date, int adults, int children, int infants)
    {
        var seed = Math.Abs(Hash(from + to)); var day = Math.Abs(Hash(date.ToString("yyyyMMdd", Inv)));
        var flights = new JsonArray();
        for (var k = 0; k < 4; k++)
        {
            var a = SimAirlines[(seed + k) % SimAirlines.Length];
            var depMin = (330 + (seed + k * 263) % 960) / 5 * 5; var dur = 120 + seed % 120 + k * 10;
            var dep = date.Date.AddMinutes(depMin); var arr = dep.AddMinutes(dur);
            var num = (1000 + (seed + k * 97) % 8000).ToString(Inv);
            var fares = new JsonArray();
            string[] classes = ["SERIES SAVER", "SERIES FLEXI", "REGULAR"];
            for (var f = 0; f < 3; f++)
            {
                var basic = 3000 + (seed % 5000) + (day + k * 311) % 1500 + f * 900;
                const int tax = 1200;
                JsonObject Detail(int pax, decimal amount) => new()
                {
                    ["PAX_Type"] = pax, ["Basic_Amount"] = amount - (pax == 2 ? 0 : tax), ["AirportTax_Amount"] = pax == 2 ? 0 : tax, ["Total_Amount"] = amount, ["Currency_Code"] = "INR",
                    ["FareClasses"] = new JsonArray(new JsonObject { ["CabinClass"] = "ECONOMY", ["Class_Code"] = new[] { "S", "F", "R" }[f], ["Class_Desc"] = classes[f], ["FareBasis"] = $"SIM{f}" }),
                    ["Free_Baggage"] = new JsonObject { ["Check_In_Baggage"] = f == 1 ? "25 Kg" : "15 Kg", ["Hand_Baggage"] = "7 Kg" },
                };
                var details = new JsonArray(Detail(0, basic + tax));
                if (children > 0) details.Add(Detail(1, basic + tax));
                if (infants > 0) details.Add(Detail(2, 1500));
                fares.Add(new JsonObject { ["FareDetails"] = details, ["Fare_Id"] = $"SIM{seed % 997}{k}{f}{day % 89}", ["Refundable"] = f > 0,
                    // Like the real JCP: some numbers come as text.
                    ["Seats_Available"] = f == 2 ? JsonValue.Create((3 + (seed + k + f) % 30).ToString(Inv)) : JsonValue.Create(3 + (seed + k + f) % 30) });
            }
            flights.Add(new JsonObject
            {
                ["Airline_Code"] = a.Code, ["Flight_Key"] = $"SIMKEY{k}", ["Flight_Numbers"] = $"{num}-{dep:MM/dd/yyyy HH:mm}", ["Origin"] = from, ["Destination"] = to,
                ["Segments"] = new JsonArray(new JsonObject
                {
                    ["Airline_Code"] = a.Code, ["Airline_Name"] = a.Name, ["Aircraft_Type"] = a.Aircraft, ["Flight_Number"] = num, ["Origin"] = from, ["Destination"] = to,
                    ["Departure_DateTime"] = dep.ToString("MM/dd/yyyy HH:mm", Inv), ["Arrival_DateTime"] = arr.ToString("MM/dd/yyyy HH:mm", Inv),
                    ["Duration"] = $"{dur / 60:00}:{dur % 60:00}", ["Origin_Terminal"] = "1",
                }),
                ["Fares"] = fares,
            });
        }
        var doc = new JsonObject
        {
            ["Response_Header"] = new JsonObject { ["Error_Code"] = "0000", ["Error_Desc"] = "SUCCESS" }, ["Search_Key"] = "SIMULATED",
            ["TripDetails"] = new JsonArray(new JsonObject { ["Trip_Id"] = 0, ["Flights"] = flights }),
        };
        return doc.ToJsonString();
    }

    private static int Hash(string s) { unchecked { var h = 17; foreach (var ch in s) h = h * 31 + ch; return h & 0x7fffffff; } }
}

[ApiController]
[Authorize]
[Route("api/supplier-apis")]
public class SupplierApisController(SupplierApiService svc) : ControllerBase
{
    [HttpGet("availability")] public Task<SupplierApiAvailabilityDto> Availability() => svc.AvailabilityAsync(User.UserId());
    [HttpGet] public Task<List<SupplierConnectionDto>> Mine() => svc.MineAsync(User.UserId());
    // Supplier logins (JCP / Airssist / Sports Events 365 / Airportzo) are the agency's own accounts: a Super admin switched into the agency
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
