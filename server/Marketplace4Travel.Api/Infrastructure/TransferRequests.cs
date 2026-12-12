using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Ola / Uber level transfers (owner, 20 Nov 2026): any pickup and drop from the place list, price by km (sellers' rate cards), and a
/// transfer request when no seller covers the route. The buyer chooses "Get quotes" (suppliers in the city answer with a price, the
/// buyer picks one) or "First to accept" (a suggested price from the admin km rates; the first supplier who accepts gets the booking).
/// An accepted quote becomes a normal booking on the supplier's car listing at the agreed price.
/// Distance: a free estimate (straight line × road factor) or Google Maps (admin switch, key stored encrypted).
/// </summary>
public enum TransferRequestMode { Quotes, FirstAccept }
public enum TransferRequestStatus { Open, Booked, Expired, Cancelled }
public enum TransferQuoteStatus { Offered, Accepted, Declined, Withdrawn }

public class TransferRequest
{
    public int Id { get; set; }
    public int BuyerId { get; set; }
    public User Buyer { get; set; } = null!;
    public string FromPlace { get; set; } = "";
    public string ToPlace { get; set; } = "";
    public string? City { get; set; }
    public string? ToCity { get; set; }
    public decimal? Km { get; set; }
    public int? Minutes { get; set; }
    public DateTime PickupAt { get; set; }
    public bool Return { get; set; }
    public DateTime? ReturnAt { get; set; }
    public int Adults { get; set; }
    public int Children { get; set; }
    public int Infants { get; set; }
    public int Bags { get; set; }
    public string? VehicleType { get; set; }
    public string? PickupAddress { get; set; }
    public string? DropAddress { get; set; }
    public string? FlightNumber { get; set; }
    public string? Notes { get; set; }
    public TransferRequestMode Mode { get; set; }
    /// <summary>First-to-accept: the price offered to suppliers (INR, from the admin km rates).</summary>
    public decimal? SuggestedPrice { get; set; }
    public string Currency { get; set; } = "INR";
    public TransferRequestStatus Status { get; set; }
    public DateTime ExpiresAt { get; set; }
    public int? BookingId { get; set; }
    public int SuppliersAlerted { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public List<TransferQuote> Quotes { get; set; } = [];
}

public class TransferQuote
{
    public int Id { get; set; }
    public int RequestId { get; set; }
    public TransferRequest Request { get; set; } = null!;
    public int SupplierId { get; set; }
    public User Supplier { get; set; } = null!;
    public int InventoryId { get; set; }
    public Inventory Inventory { get; set; } = null!;
    /// <summary>The whole trip (all vehicles, return included) in the listing's currency.</summary>
    public decimal Price { get; set; }
    public string Currency { get; set; } = "INR";
    public string? Note { get; set; }
    public TransferQuoteStatus Status { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public record VehicleRateDto(string Type, decimal BaseFare, decimal PerKm, decimal MinFare, int Seats);
public record TransferSettingsDto(bool KmPricing, string DistanceMode, decimal RoadFactor, bool GoogleKeySet, string? GoogleKeyLast4, bool Requests, bool PublicRequests,
    int QuoteMinutes, int FirstAcceptMinutes, List<VehicleRateDto> SuggestRates, int MinNoticeHours, bool ShowApprox = true);
public record TransferSettingsUpdate(bool KmPricing, string DistanceMode, decimal RoadFactor, string? GoogleKey, bool Requests, bool PublicRequests,
    int QuoteMinutes, int FirstAcceptMinutes, List<VehicleRateDto> SuggestRates, int MinNoticeHours, bool ShowApprox = true);
public record DistanceDto(decimal Km, int Minutes, string Source, string? FromCity, string? ToCity,
    double? FromLat = null, double? FromLng = null, double? ToLat = null, double? ToLng = null);
/// <summary>An approximate fare per vehicle type from the admin km rates (owner's colleague, 23 Nov 2026: "km approx price").</summary>
public record ApproxFareDto(string Type, int Seats, int Vehicles, decimal Price, string Currency);
public record TransferRequestCreate(string From, string To, DateTime PickupAt, int Adults, int Children, int Infants, int Bags, bool Return, DateTime? ReturnAt,
    string Mode, string? VehicleType, string? PickupAddress, string? DropAddress, string? FlightNumber, string? Notes, bool AcceptWarning = false);
public record TransferQuoteCreate(int InventoryId, decimal Price, string? Note);
public record TransferAcceptFirst(int InventoryId);
public record TransferQuoteDto(int Id, string Supplier, int SupplierId, int InventoryId, string Vehicle, string? VehicleType, int? Seats, decimal Price, string Currency, string? Note,
    string Status, DateTime CreatedAt, TrustBadgesDto? Trust);
public record TransferRequestDto(int Id, string Reference, string From, string To, string? City, decimal? Km, int? Minutes, DateTime PickupAt, bool Return, DateTime? ReturnAt,
    int Adults, int Children, int Infants, int Bags, string? VehicleType, string? PickupAddress, string? DropAddress, string? FlightNumber, string? Notes, string Mode,
    decimal? SuggestedPrice, string Currency, string Status, DateTime ExpiresAt, int? BookingId, string? BookingReference, int SuppliersAlerted, DateTime CreatedAt,
    string? Buyer, List<TransferQuoteDto> Quotes, TransferQuoteDto? MyQuote);
public record MyCarDto(int Id, string Title, string? VehicleType, int? Seats, int? Bags, string Currency, decimal? KmPrice);

/// <summary>Distance between two places: Google Maps when switched on (cached), else the free estimate from the place list.</summary>
public class TransferDistance(AppDbContext db, IHttpClientFactory http, IDataProtectionProvider protection, ILogger<TransferDistance> log, GoogleMapsService maps)
{
    private static readonly ConcurrentDictionary<string, (DistanceDto? D, DateTime At)> Cache = new();
    private IDataProtector P => protection.CreateProtector("google-maps-key");

    public async Task<DistanceDto?> KmAsync(string? from, string? to)
    {
        if (string.IsNullOrWhiteSpace(from) || string.IsNullOrWhiteSpace(to)) return null;
        var key = $"{from.Trim().ToLowerInvariant()}|{to.Trim().ToLowerInvariant()}";
        if (Cache.TryGetValue(key, out var hit) && hit.At > DateTime.UtcNow.AddHours(-12)) return hit.D;
        var s = await TransferRequestService.SettingsRawAsync(db);
        var a = Places.Find(from); var b = Places.Find(to);
        // A point dropped on the map ("Pinned near …, City @lat,lng") is exact; otherwise the known place.
        var pa = Places.Pin(from) ?? (a != null ? (a.Lat, a.Lng) : null);
        var pb = Places.Pin(to) ?? (b != null ? (b.Lat, b.Lng) : null);
        DistanceDto? d = null;
        if (await maps.UseAsync(GoogleFeature.Distance) is { } gkey)
            d = await GoogleAsync(gkey, Places.Pin(from) is { } fp ? Inv(fp) : from, Places.Pin(to) is { } tp ? Inv(tp) : to, a?.City, b?.City);
        if (d == null && pa is { } x && pb is { } y)
        {
            var factor = decimal.TryParse(s.GetValueOrDefault("transfers.roadFactor"), NumberStyles.Any, CultureInfo.InvariantCulture, out var f) && f is >= 1 and <= 3 ? f : 1.3m;
            var km = Math.Max(1, Math.Round((decimal)Places.Km(x.Lat, x.Lng, y.Lat, y.Lng) * factor, 1));
            d = new DistanceDto(km, Minutes(km), "Estimate", a?.City, b?.City);
        }
        if (d != null) d = d with { FromLat = pa?.Lat, FromLng = pa?.Lng, ToLat = pb?.Lat, ToLng = pb?.Lng };
        if (Cache.Count > 5000) Cache.Clear();
        Cache[key] = (d, DateTime.UtcNow);
        return d;
    }

    private static string Inv((double Lat, double Lng) p) => FormattableString.Invariant($"{p.Lat:0.######},{p.Lng:0.######}");

    public static int Minutes(decimal km) => Math.Max(5, (int)Math.Round((double)km / (km > 40 ? 55 : 30) * 60 / 5) * 5);

    internal string? GoogleKey(Dictionary<string, string> s)
    {
        var enc = s.GetValueOrDefault("transfers.googleKey");
        if (string.IsNullOrEmpty(enc)) return null;
        try { return P.Unprotect(enc); } catch { return null; }
    }
    internal string Protect(string key) => P.Protect(key);

    private async Task<DistanceDto?> GoogleAsync(string key, string from, string to, string? fromCity, string? toCity)
    {
        try
        {
            var url = $"https://maps.googleapis.com/maps/api/distancematrix/json?units=metric&origins={Uri.EscapeDataString(from)}&destinations={Uri.EscapeDataString(to)}&key={Uri.EscapeDataString(key)}";
            using var res = await http.CreateClient("maps").GetAsync(url);
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
            var el = doc.RootElement.GetProperty("rows")[0].GetProperty("elements")[0];
            if (el.GetProperty("status").GetString() != "OK") return null;
            var meters = el.GetProperty("distance").GetProperty("value").GetDouble();
            var secs = el.GetProperty("duration").GetProperty("value").GetDouble();
            return new DistanceDto(Math.Round((decimal)meters / 1000m, 1), Math.Max(5, (int)Math.Round(secs / 60)), "Google Maps", fromCity, toCity);
        }
        catch (Exception e) { log.LogWarning(e, "Google distance failed"); return null; }
    }

    /// <summary>Address suggestions from Google Places (Keys &amp; Gateways → Google Maps → place search).</summary>
    public async Task<List<string>> SuggestAsync(string q) => (await maps.SuggestAsync(q)).Select(x => x.Label).ToList();

    /// <summary>A Google key is available (Keys &amp; Gateways, or the one saved in Transfers).</summary>
    public async Task<bool> HasKeyAsync() => await maps.ServerKeyAsync() != null;
}

public class TransferRequestService(AppDbContext db, NotificationService notify, TransferDistance distance, MarketService market, IServiceProvider services)
{
    public static readonly List<VehicleRateDto> DefaultRates =
    [
        new("Hatchback", 80, 12, 300, 4), new("Sedan", 100, 14, 350, 4), new("SUV", 150, 18, 500, 6), new("Tempo Traveller", 300, 26, 1200, 12), new("Mini bus", 500, 38, 2500, 20),
    ];

    internal static async Task<Dictionary<string, string>> SettingsRawAsync(AppDbContext db) =>
        await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("transfers.")).ToDictionaryAsync(s => s.Key, s => s.Value);

    public async Task<TransferSettingsDto> SettingsAsync()
    {
        var s = await SettingsRawAsync(db);
        int I(string k, int d) => int.TryParse(s.GetValueOrDefault(k), out var v) ? v : d;
        var factor = decimal.TryParse(s.GetValueOrDefault("transfers.roadFactor"), NumberStyles.Any, CultureInfo.InvariantCulture, out var f) ? f : 1.3m;
        List<VehicleRateDto> rates;
        try { rates = JsonSerializer.Deserialize<List<VehicleRateDto>>(s.GetValueOrDefault("transfers.suggestRates") ?? "", Contracts.Json.Options) ?? DefaultRates; } catch { rates = DefaultRates; }
        var key = distance.GoogleKey(s);
        return new TransferSettingsDto(s.GetValueOrDefault("transfers.km") != "false", s.GetValueOrDefault("transfers.distance") == "Google" ? "Google" : "Estimate", factor,
            key != null, key?.Length >= 4 ? key[^4..] : null, s.GetValueOrDefault("transfers.requests") != "false", s.GetValueOrDefault("transfers.publicRequests") == "true",
            I("transfers.quoteMinutes", 120), I("transfers.firstAcceptMinutes", 30), rates.Count > 0 ? rates : DefaultRates, I("transfers.minNotice", 2), s.GetValueOrDefault("transfers.showApprox") != "false");
    }

    public async Task SaveSettingsAsync(TransferSettingsUpdate u)
    {
        if (u.DistanceMode is not ("Estimate" or "Google")) throw new AppException("Choose the free estimate or Google Maps.");
        if (u.RoadFactor is < 1 or > 3) throw new AppException("The road factor must be 1.0 to 3.0 (1.3 is typical in cities).");
        if (u.QuoteMinutes is < 10 or > 2880 || u.FirstAcceptMinutes is < 5 or > 1440 || u.MinNoticeHours is < 0 or > 72) throw new AppException("Check the time limits.");
        if (u.SuggestRates.Count == 0 || u.SuggestRates.Any(r => string.IsNullOrWhiteSpace(r.Type) || r.PerKm <= 0 || r.BaseFare < 0 || r.MinFare < 0 || r.Seats < 1)) throw new AppException("Each vehicle needs a name, a rate per km above 0 and seats.");
        var current = await SettingsRawAsync(db);
        if (u.DistanceMode == "Google" && string.IsNullOrWhiteSpace(u.GoogleKey) && !await distance.HasKeyAsync())
            throw new AppException("Add the Google Maps key in Admin → Keys & Gateways (or here) to use Google Maps.");
        var inv = CultureInfo.InvariantCulture;
        var pairs = new List<(string, string)> { ("transfers.km", u.KmPricing ? "true" : "false"), ("transfers.distance", u.DistanceMode), ("transfers.roadFactor", u.RoadFactor.ToString(inv)),
            ("transfers.requests", u.Requests ? "true" : "false"), ("transfers.publicRequests", u.PublicRequests ? "true" : "false"), ("transfers.quoteMinutes", u.QuoteMinutes.ToString(inv)),
            ("transfers.firstAcceptMinutes", u.FirstAcceptMinutes.ToString(inv)), ("transfers.minNotice", u.MinNoticeHours.ToString(inv)), ("transfers.showApprox", u.ShowApprox ? "true" : "false"),
            ("transfers.suggestRates", JsonSerializer.Serialize(u.SuggestRates.Select(r => r with { Type = r.Type.Trim() }).Take(12), Contracts.Json.Options)) };
        if (!string.IsNullOrWhiteSpace(u.GoogleKey)) pairs.Add(("transfers.googleKey", distance.Protect(u.GoogleKey.Trim())));
        foreach (var (k, v) in pairs)
        {
            var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await db.SaveChangesAsync();
    }

    /// <summary>The suggested first-to-accept price for a vehicle type (INR, whole trip, all vehicles).</summary>
    public static decimal? Suggest(TransferSettingsDto s, string? vehicleType, decimal? km, bool ret, int pax, out string type)
    {
        var rate = s.SuggestRates.FirstOrDefault(r => r.Type.Equals(vehicleType, StringComparison.OrdinalIgnoreCase))
                   ?? s.SuggestRates.Where(r => r.Seats >= pax).OrderBy(r => r.Seats).FirstOrDefault() ?? s.SuggestRates.OrderByDescending(r => r.Seats).First();
        type = rate.Type;
        if (km is not { } k) return null;
        var vehicles = Math.Max(1, (int)Math.Ceiling(pax / (double)rate.Seats));
        var leg = Math.Max(rate.MinFare, rate.BaseFare + rate.PerKm * Math.Ceiling(k));
        return Math.Round(leg * (ret ? 2 : 1) * vehicles / 10m) * 10m;
    }

    /// <summary>Approximate fares per vehicle type (INR, whole trip) for a known distance: the cheapest type first; types too small are left out.</summary>
    public static List<ApproxFareDto> Approx(TransferSettingsDto s, decimal? km, bool ret, int pax)
    {
        if (km == null || s.SuggestRates.Count == 0) return [];
        var list = new List<ApproxFareDto>();
        foreach (var r in s.SuggestRates.Where(r => r.Seats > 0))
        {
            var vehicles = Math.Max(1, (int)Math.Ceiling(pax / (double)r.Seats));
            if (vehicles > 3) continue;
            if (Suggest(s, r.Type, km, ret, pax, out _) is { } price) list.Add(new ApproxFareDto(r.Type, r.Seats, vehicles, price, "INR"));
        }
        return list.OrderBy(x => x.Price).ToList();
    }

    private static string Ref(TransferRequest r) => $"TR{r.Id:D5}";

    /// <summary>The cities a supplier serves with cars: listing city, places covered, rate-card places and km cities.</summary>
    private async Task<Dictionary<int, HashSet<string>>> SupplierCitiesAsync(int? supplierId = null)
    {
        var cars = await db.Inventories.AsNoTracking()
            .Where(i => i.Category == InventoryCategory.Car && i.Status == InventoryStatus.Active && i.SourceInventoryId == null && (supplierId == null || i.SellerId == supplierId))
            .Select(i => new { i.SellerId, i.Origin, i.Destination, i.RateCardJson }).ToListAsync();
        var map = new Dictionary<int, HashSet<string>>();
        foreach (var c in cars)
        {
            var set = map.TryGetValue(c.SellerId, out var x) ? x : map[c.SellerId] = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            void Add(string? place)
            {
                if (string.IsNullOrWhiteSpace(place)) return;
                foreach (var part in place.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                {
                    set.Add(part);
                    if (Places.Find(part) is { } p) set.Add(p.City);
                }
            }
            Add(c.Origin); Add(c.Destination);
            if (RateCards.Parse(c.RateCardJson) is { } card)
            {
                foreach (var o in card.Options.Where(o => RateCards.IsTransfer(o.Group))) { Add(o.Place); Add(o.Title); }
                foreach (var city in card.Km?.Cities ?? []) Add(city);
            }
        }
        return map;
    }

    public async Task<TransferRequest> CreateAsync(int buyerId, TransferRequestCreate r)
    {
        var s = await SettingsAsync();
        if (!s.Requests) throw new AppException("Transfer requests are switched off.", 404);
        var buyer = await db.Users.FirstAsync(u => u.Id == buyerId);
        if (buyer.Role != UserRole.Agent) throw new AppException("Log in as an agency to send a transfer request.", 403);
        string C(string? v, int max) => string.IsNullOrWhiteSpace(v) ? "" : v.Trim().Length > max ? v.Trim()[..max] : v.Trim();
        var from = C(r.From, 200); var to = C(r.To, 200);
        if (from.Length == 0 || to.Length == 0) throw new AppException("Choose the pickup and the drop.");
        if (string.Equals(from, to, StringComparison.OrdinalIgnoreCase)) throw new AppException("The pickup and the drop are the same.");
        if (r.Adults < 1 || r.Adults > 60 || r.Children is < 0 or > 60 || r.Infants is < 0 or > 20 || r.Bags is < 0 or > 100) throw new AppException("Check the number of passengers and bags.");
        if (r.PickupAt < Places.LocalNow(r.From).AddHours(s.MinNoticeHours)) throw new AppException($"The pickup must be at least {s.MinNoticeHours} hour(s) from now.");
        if (r.Return && (r.ReturnAt == null || r.ReturnAt <= r.PickupAt)) throw new AppException("Enter a return date and time after the pickup.");
        var mode = r.Mode == "FirstAccept" ? TransferRequestMode.FirstAccept : TransferRequestMode.Quotes;
        var d = await distance.KmAsync(from, to);
        // Transfer limits (2 Dec 2026): blocked = refused; a warning must be accepted (428 → the screen asks, then sends AcceptWarning).
        var lim = await services.GetRequiredService<TransferLimitService>().CheckAsync(from, to, d?.Km, r.VehicleType);
        if (lim.Blocked) throw new AppException(lim.Reasons.First());
        if (lim.Level == "warn" && !r.AcceptWarning) throw new AppException(string.Join(" ", lim.Reasons) + " Send the request anyway?", 428);
        var pax = r.Adults + r.Children + r.Infants;
        var suggested = Suggest(s, r.VehicleType, d?.Km, r.Return, pax, out var type);
        if (mode == TransferRequestMode.FirstAccept && suggested == null) throw new AppException("We couldn't work out the distance, so there is no suggested price. Choose places from the list, or ask for quotes.");
        var city = d?.FromCity ?? Places.Find(from)?.City ?? from.Split(',').Last().Trim();
        var toCity = d?.ToCity ?? Places.Find(to)?.City ?? to.Split(',').Last().Trim();
        var req = new TransferRequest
        {
            BuyerId = buyerId, FromPlace = from, ToPlace = to, City = C(city, 80), ToCity = C(toCity, 80), Km = d?.Km, Minutes = d?.Minutes, PickupAt = r.PickupAt, Return = r.Return,
            ReturnAt = r.Return ? r.ReturnAt : null, Adults = r.Adults, Children = r.Children, Infants = r.Infants, Bags = r.Bags,
            VehicleType = mode == TransferRequestMode.FirstAccept ? type : NullIf(C(r.VehicleType, 40)), PickupAddress = NullIf(C(r.PickupAddress, 200)), DropAddress = NullIf(C(r.DropAddress, 200)),
            FlightNumber = NullIf(C(r.FlightNumber, 20)), Notes = NullIf(C(r.Notes, 500)), Mode = mode, SuggestedPrice = mode == TransferRequestMode.FirstAccept ? suggested : null,
            Status = TransferRequestStatus.Open, ExpiresAt = DateTime.UtcNow.AddMinutes(mode == TransferRequestMode.FirstAccept ? s.FirstAcceptMinutes : s.QuoteMinutes),
        };
        db.TransferRequests.Add(req);
        await db.SaveChangesAsync();
        // Alert every car supplier serving the pickup or drop city (not the buyer itself).
        var cities = await SupplierCitiesAsync();
        var keys = Places.CityKeys(req.City); keys.UnionWith(Places.CityKeys(req.ToCity));
        var suppliers = cities.Where(kv => kv.Key != buyerId && kv.Value.Overlaps(keys)).Select(kv => kv.Key).ToList();
        req.SuppliersAlerted = suppliers.Count;
        var what = $"{from} → {to}{(req.Km != null ? $" (about {req.Km:0} km)" : "")}, {r.PickupAt:dd MMM yyyy, HH:mm}, {pax} passenger(s)";
        foreach (var sid in suppliers)
            await notify.NotifyAsync(sid, "transfer.request", mode == TransferRequestMode.FirstAccept ? "Transfer request: first to accept" : "Transfer request: send your price",
                mode == TransferRequestMode.FirstAccept ? $"{Ref(req)}: {what}. Offered price ₹{suggested:N0} ({type}). The first supplier to accept gets the booking." : $"{Ref(req)}: {what}. Send your price before {await AgencyTime.FormatForAsync(db, sid, req.ExpiresAt)}.",
                "/app/transfer-requests?tab=incoming", email: false, sms: true, whatsapp: true);
        await db.SaveChangesAsync();
        return req;
    }
    private static string? NullIf(string s) => s.Length == 0 ? null : s;

    private async Task ExpireAsync()
    {
        var now = DateTime.UtcNow;
        var stale = await db.TransferRequests.Where(r => r.Status == TransferRequestStatus.Open && r.ExpiresAt < now && (r.Mode == TransferRequestMode.FirstAccept || !r.Quotes.Any(q => q.Status == TransferQuoteStatus.Offered))).ToListAsync();
        foreach (var r in stale) r.Status = TransferRequestStatus.Expired;
        if (stale.Count > 0) await db.SaveChangesAsync();
    }

    private IQueryable<TransferRequest> Full => db.TransferRequests.Include(r => r.Buyer).Include(r => r.Quotes).ThenInclude(q => q.Supplier).Include(r => r.Quotes).ThenInclude(q => q.Inventory);

    private async Task<TransferRequestDto> DtoAsync(TransferRequest r, int viewerId, bool asSupplier)
    {
        string? bref = r.BookingId != null ? await db.Bookings.Where(b => b.Id == r.BookingId).Select(b => b.Reference).FirstOrDefaultAsync() : null;
        var trust = services.GetService<TrustService>();
        async Task<TransferQuoteDto> Q(TransferQuote q) => new(q.Id, q.Supplier.AgencyName, q.SupplierId, q.InventoryId, q.Inventory.Title, CatalogService.Attr(q.Inventory, "vehicleType"),
            int.TryParse(CatalogService.Attr(q.Inventory, "seats"), out var st) ? st : null, q.Price, q.Currency, q.Note, q.Status.ToString(), q.CreatedAt,
            trust == null ? null : (await trust.BadgesAsync([q.SupplierId])).GetValueOrDefault(q.SupplierId));
        var quotes = new List<TransferQuoteDto>();
        if (!asSupplier) foreach (var q in r.Quotes.OrderBy(q => q.Price)) quotes.Add(await Q(q));
        var mine = asSupplier && r.Quotes.FirstOrDefault(q => q.SupplierId == viewerId) is { } m ? await Q(m) : null;
        return new TransferRequestDto(r.Id, Ref(r), r.FromPlace, r.ToPlace, r.City, r.Km, r.Minutes, r.PickupAt, r.Return, r.ReturnAt, r.Adults, r.Children, r.Infants, r.Bags,
            r.VehicleType, r.PickupAddress, r.DropAddress, r.FlightNumber, r.Notes, r.Mode.ToString(), r.SuggestedPrice, r.Currency, r.Status.ToString(), r.ExpiresAt, r.BookingId, bref,
            r.SuppliersAlerted, r.CreatedAt, asSupplier ? r.Buyer.AgencyName : null, quotes, mine);
    }

    public async Task<List<TransferRequestDto>> MineAsync(int buyerId)
    {
        await ExpireAsync();
        var list = await Full.AsNoTracking().Where(r => r.BuyerId == buyerId).OrderByDescending(r => r.Id).Take(100).ToListAsync();
        var res = new List<TransferRequestDto>();
        foreach (var r in list) res.Add(await DtoAsync(r, buyerId, false));
        return res;
    }

    /// <summary>Supplier: open requests in its cities, plus requests it has quoted on.</summary>
    public async Task<List<TransferRequestDto>> IncomingAsync(int supplierId)
    {
        await ExpireAsync();
        var cities = (await SupplierCitiesAsync(supplierId)).GetValueOrDefault(supplierId) ?? [];
        var since = DateTime.UtcNow.AddDays(-30);
        var list = await Full.AsNoTracking().Where(r => r.BuyerId != supplierId && r.CreatedAt >= since && (r.Status == TransferRequestStatus.Open || r.Quotes.Any(q => q.SupplierId == supplierId)))
            .OrderByDescending(r => r.Id).Take(300).ToListAsync();
        var res = new List<TransferRequestDto>();
        foreach (var r in list.Where(r => r.Quotes.Any(q => q.SupplierId == supplierId) || Places.CityKeys(r.City).Overlaps(cities) || Places.CityKeys(r.ToCity).Overlaps(cities)).Take(100))
            res.Add(await DtoAsync(r, supplierId, true));
        return res;
    }

    public async Task<List<MyCarDto>> MyCarsAsync(int supplierId, int? requestId)
    {
        var req = requestId == null ? null : await db.TransferRequests.AsNoTracking().FirstOrDefaultAsync(r => r.Id == requestId);
        var cars = await db.Inventories.AsNoTracking().Where(i => i.SellerId == supplierId && i.Category == InventoryCategory.Car && i.Status == InventoryStatus.Active && i.SourceInventoryId == null).OrderBy(i => i.Title).ToListAsync();
        return cars.Select(i =>
        {
            decimal? kmPrice = null;
            if (req?.Km is { } km && RateCards.Parse(i.RateCardJson)?.Km is { } k && km <= k.MaxKm) kmPrice = RateCards.KmFare(k, km) * (req.Return ? 2 : 1);
            return new MyCarDto(i.Id, i.Title, CatalogService.Attr(i, "vehicleType"), int.TryParse(CatalogService.Attr(i, "seats"), out var s) ? s : null,
                int.TryParse(CatalogService.Attr(i, "bags"), out var b) ? b : null, i.Currency, kmPrice);
        }).ToList();
    }

    private async Task<(TransferRequest Req, Inventory Car)> SupplierCheckAsync(int supplierId, int requestId, int inventoryId)
    {
        await ExpireAsync();
        var req = await Full.FirstOrDefaultAsync(r => r.Id == requestId) ?? throw new AppException("Request not found.", 404);
        if (req.BuyerId == supplierId) throw new AppException("This is your own request.");
        if (req.Status != TransferRequestStatus.Open) throw new AppException(req.Status == TransferRequestStatus.Booked ? "Another supplier already got this booking." : "This request is closed.");
        var cities = (await SupplierCitiesAsync(supplierId)).GetValueOrDefault(supplierId) ?? [];
        if (!Places.CityKeys(req.City).Overlaps(cities) && !Places.CityKeys(req.ToCity).Overlaps(cities)) throw new AppException("This request is outside the cities your cars serve.", 403);
        var car = await db.Inventories.FirstOrDefaultAsync(i => i.Id == inventoryId && i.SellerId == supplierId && i.Category == InventoryCategory.Car && i.Status == InventoryStatus.Active && i.SourceInventoryId == null)
                  ?? throw new AppException("Choose one of your active car listings.");
        if (car.EndDate is { } end && end.Date < (req.ReturnAt ?? req.PickupAt).Date) throw new AppException("That car listing ends before the trip. Extend its dates first.");
        return (req, car);
    }

    public async Task<TransferRequestDto> QuoteAsync(int supplierId, int requestId, TransferQuoteCreate q)
    {
        var (req, car) = await SupplierCheckAsync(supplierId, requestId, q.InventoryId);
        if (req.Mode != TransferRequestMode.Quotes) throw new AppException("This request goes to the first supplier who accepts the offered price.");
        if (req.ExpiresAt < DateTime.UtcNow) throw new AppException("The time for quotes is over.");
        if (q.Price <= 0 || q.Price > 10_000_000) throw new AppException("Enter your price for the whole trip.");
        var existing = req.Quotes.FirstOrDefault(x => x.SupplierId == supplierId);
        if (existing is { Status: TransferQuoteStatus.Accepted }) throw new AppException("Your price was already accepted.");
        if (existing == null) { existing = new TransferQuote { RequestId = req.Id, SupplierId = supplierId }; db.TransferQuotes.Add(existing); }
        existing.InventoryId = car.Id; existing.Price = Math.Round(q.Price, 2); existing.Currency = car.Currency;
        existing.Note = string.IsNullOrWhiteSpace(q.Note) ? null : q.Note.Trim()[..Math.Min(300, q.Note.Trim().Length)];
        existing.Status = TransferQuoteStatus.Offered; existing.CreatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var supplier = await db.Users.Where(u => u.Id == supplierId).Select(u => u.AgencyName).FirstAsync();
        await notify.NotifyAsync(req.BuyerId, "transfer.quote", "New price for your transfer", $"{Ref(req)}: {supplier} can do {req.FromPlace} → {req.ToPlace} for {car.Currency} {existing.Price:N0}. Open the request to compare and book.",
            "/app/transfer-requests", email: false, sms: true, whatsapp: true);
        await db.SaveChangesAsync();
        return await DtoAsync(await Full.AsNoTracking().FirstAsync(r => r.Id == requestId), supplierId, true);
    }

    /// <summary>First to accept: the supplier takes the request at the offered price; the booking is created for the buyer at once.</summary>
    public async Task<TransferRequestDto> AcceptFirstAsync(int supplierId, int requestId, TransferAcceptFirst a)
    {
        var (req, car) = await SupplierCheckAsync(supplierId, requestId, a.InventoryId);
        if (req.Mode != TransferRequestMode.FirstAccept || req.SuggestedPrice == null) throw new AppException("This request asks for quotes: send your price.");
        if (req.ExpiresAt < DateTime.UtcNow) throw new AppException("This request has expired.");
        if (!car.Currency.Equals(req.Currency, StringComparison.OrdinalIgnoreCase)) throw new AppException($"The offered price is in {req.Currency}; choose a car listed in {req.Currency}.");
        var quote = new TransferQuote { RequestId = req.Id, SupplierId = supplierId, InventoryId = car.Id, Price = req.SuggestedPrice.Value, Currency = req.Currency, Status = TransferQuoteStatus.Accepted, Note = "Accepted the offered price" };
        db.TransferQuotes.Add(quote);
        // Claim the request first so two suppliers can't both get it.
        var claimed = await db.TransferRequests.Where(r => r.Id == req.Id && r.Status == TransferRequestStatus.Open).ExecuteUpdateAsync(x => x.SetProperty(r => r.Status, TransferRequestStatus.Booked));
        if (claimed == 0) throw new AppException("Another supplier already got this booking.");
        await db.SaveChangesAsync();
        try { await BookAsync(req, quote); }
        catch { await db.TransferRequests.Where(r => r.Id == req.Id).ExecuteUpdateAsync(x => x.SetProperty(r => r.Status, TransferRequestStatus.Open)); db.TransferQuotes.Remove(quote); await db.SaveChangesAsync(); throw; }
        return await DtoAsync(await Full.AsNoTracking().FirstAsync(r => r.Id == requestId), supplierId, true);
    }

    /// <summary>The buyer accepts a quote: booking at the agreed price.</summary>
    public async Task<TransferRequestDto> AcceptQuoteAsync(int buyerId, int requestId, int quoteId)
    {
        await ExpireAsync();
        var req = await Full.FirstOrDefaultAsync(r => r.Id == requestId && r.BuyerId == buyerId) ?? throw new AppException("Request not found.", 404);
        if (req.Status != TransferRequestStatus.Open) throw new AppException("This request is closed.");
        var quote = req.Quotes.FirstOrDefault(q => q.Id == quoteId && q.Status == TransferQuoteStatus.Offered) ?? throw new AppException("That price is no longer available.");
        quote.Status = TransferQuoteStatus.Accepted;
        req.Status = TransferRequestStatus.Booked;
        await db.SaveChangesAsync();
        try { await BookAsync(req, quote); }
        catch { quote.Status = TransferQuoteStatus.Offered; req.Status = TransferRequestStatus.Open; await db.SaveChangesAsync(); throw; }
        foreach (var other in req.Quotes.Where(q => q.Id != quote.Id && q.Status == TransferQuoteStatus.Offered))
        {
            other.Status = TransferQuoteStatus.Declined;
            await notify.NotifyAsync(other.SupplierId, "transfer.lost", "Transfer request booked elsewhere", $"{Ref(req)}: the buyer chose another price.", "/app/transfer-requests?tab=incoming", email: false);
        }
        await db.SaveChangesAsync();
        return await DtoAsync(await Full.AsNoTracking().FirstAsync(r => r.Id == requestId), buyerId, false);
    }

    private async Task BookAsync(TransferRequest req, TransferQuote quote)
    {
        var trip = new TransferTrip(req.Return, req.PickupAt, req.FlightNumber, req.Adults, req.Children, req.Bags, req.PickupAddress, req.DropAddress, req.ReturnAt, null, req.Infants, false,
            req.FromPlace, req.ToPlace, req.Km);
        var booking = await market.CreateBookingAsync(req.BuyerId, new CreateBookingRequest(quote.InventoryId, 1, req.PickupAt.Date, null, null, null,
            $"Transfer request TR{req.Id:D5}{(req.Notes != null ? $": {req.Notes}" : "")}", null, false, new RateSelection($"treq:{quote.Id}", false, null, trip)));
        req.BookingId = booking.Id;
        await db.TransferRequests.Where(r => r.Id == req.Id).ExecuteUpdateAsync(x => x.SetProperty(r => r.BookingId, booking.Id).SetProperty(r => r.Status, TransferRequestStatus.Booked));
        await notify.NotifyAsync(quote.SupplierId, "transfer.booked", "Transfer booked with you",
            $"TR{req.Id:D5} is now booking {booking.Reference}: {req.FromPlace} → {req.ToPlace}, {req.PickupAt:dd MMM yyyy, HH:mm}. Confirm it and send the driver details.", "/app/sales", sms: true, whatsapp: true);
        await notify.NotifyAsync(req.BuyerId, "transfer.booked", "Transfer booked", $"TR{req.Id:D5} is booking {booking.Reference} with {quote.Supplier?.AgencyName ?? "the supplier"}.", "/app/trips", email: false);
        await db.SaveChangesAsync();
    }

    public async Task CancelAsync(int buyerId, int requestId)
    {
        var req = await Full.FirstOrDefaultAsync(r => r.Id == requestId && r.BuyerId == buyerId) ?? throw new AppException("Request not found.", 404);
        if (req.Status != TransferRequestStatus.Open) throw new AppException("Only open requests can be cancelled.");
        req.Status = TransferRequestStatus.Cancelled;
        foreach (var q in req.Quotes.Where(q => q.Status == TransferQuoteStatus.Offered)) q.Status = TransferQuoteStatus.Declined;
        await db.SaveChangesAsync();
    }

    /// <summary>MarketService: an accepted quote's price (the supplier's own price for this buyer) and a summary for the booking.</summary>
    public static async Task<(decimal Price, string Summary)?> AcceptedQuoteAsync(AppDbContext db, string? optionId, int inventoryId, int? buyerId)
    {
        if (optionId == null || !optionId.StartsWith("treq:") || !int.TryParse(optionId[5..], out var qid)) return null;
        var q = await db.TransferQuotes.AsNoTracking().Include(x => x.Request).FirstOrDefaultAsync(x => x.Id == qid && x.InventoryId == inventoryId && x.Status == TransferQuoteStatus.Accepted)
                ?? throw new AppException("This transfer price is no longer valid.");
        if (buyerId != null && q.Request.BuyerId != buyerId) throw new AppException("This transfer price is for another agency.", 403);
        var r = q.Request;
        var pax = $"{r.Adults} adult(s){(r.Children > 0 ? $", {r.Children} child(ren)" : "")}{(r.Infants > 0 ? $", {r.Infants} infant(s)" : "")}, {r.Bags} bag(s)";
        var parts = new List<string> { $"{r.FromPlace} → {r.ToPlace}{(r.Km != null ? $" · about {r.Km:0} km" : "")} · {(r.Return ? "Return" : "One way")}", $"Pickup {r.PickupAt:dd MMM yyyy HH:mm}{(r.FlightNumber != null ? $" ({r.FlightNumber})" : "")}", pax };
        if (r.PickupAddress != null) parts.Add($"From: {r.PickupAddress}");
        if (r.DropAddress != null) parts.Add($"To: {r.DropAddress}");
        if (r.Return) parts.Add($"Return {r.ReturnAt:dd MMM yyyy HH:mm}");
        parts.Add($"Agreed price (transfer request TR{r.Id:D5})");
        return (q.Price, string.Join(" · ", parts));
    }

    public async Task<List<TransferRequestDto>> AdminListAsync()
    {
        await ExpireAsync();
        var list = await Full.AsNoTracking().OrderByDescending(r => r.Id).Take(200).ToListAsync();
        var res = new List<TransferRequestDto>();
        foreach (var r in list) { var d = await DtoAsync(r, 0, false); res.Add(d with { Buyer = r.Buyer.AgencyName }); }
        return res;
    }
}

[ApiController]
[Route("api/transfer-requests")]
[Authorize]
public class TransferRequestsController(TransferRequestService svc, TransferDistance distance) : ControllerBase
{
    [HttpPost] public async Task<TransferRequestDto> Create(TransferRequestCreate r) { var req = await svc.CreateAsync(User.UserId(), r); return (await svc.MineAsync(User.UserId())).First(x => x.Id == req.Id); }
    [HttpGet("mine")] public Task<List<TransferRequestDto>> Mine() => svc.MineAsync(User.UserId());
    [HttpGet("incoming")] public Task<List<TransferRequestDto>> Incoming() => svc.IncomingAsync(User.UserId());
    [HttpGet("my-cars")] public Task<List<MyCarDto>> MyCars([FromQuery] int? request) => svc.MyCarsAsync(User.UserId(), request);
    [HttpPost("{id:int}/quote")] public Task<TransferRequestDto> Quote(int id, TransferQuoteCreate q) => svc.QuoteAsync(User.UserId(), id, q);
    [HttpPost("{id:int}/accept")] public Task<TransferRequestDto> AcceptFirst(int id, TransferAcceptFirst a) => svc.AcceptFirstAsync(User.UserId(), id, a);
    [HttpPost("{id:int}/quotes/{quoteId:int}/accept")] public Task<TransferRequestDto> AcceptQuote(int id, int quoteId) => svc.AcceptQuoteAsync(User.UserId(), id, quoteId);
    [HttpPost("{id:int}/cancel")] public async Task<IActionResult> Cancel(int id) { await svc.CancelAsync(User.UserId(), id); return Ok(new { message = "Request cancelled." }); }

    /// <summary>Distance and the suggested first-to-accept price, before sending (anyone logged in).</summary>
    [HttpGet("estimate")]
    public async Task<IActionResult> Estimate([FromQuery] string from, [FromQuery] string to, [FromQuery] int pax = 1, [FromQuery] bool ret = false, [FromQuery] string? vehicle = null)
    {
        var s = await svc.SettingsAsync();
        var d = await distance.KmAsync(from, to);
        var rates = s.SuggestRates.Select(r => new { r.Type, r.Seats, price = TransferRequestService.Suggest(s, r.Type, d?.Km, ret, pax, out _) }).ToList();
        return Ok(new { distance = d, rates, s.Requests, s.QuoteMinutes, s.FirstAcceptMinutes });
    }
}

[ApiController]
[Route("api/places")]
public class PlaceSuggestController(TransferDistance distance) : ControllerBase
{
    private static readonly ConcurrentDictionary<string, (int N, DateTime Since)> Hits = new();
    /// <summary>Google address suggestions (only when Google Maps is on). 30 a minute per address, to keep the bill in check.</summary>
    [HttpGet("suggest"), AllowAnonymous]
    public async Task<List<string>> Suggest([FromQuery] string q)
    {
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "?";
        var h = Hits.AddOrUpdate(ip, _ => (1, DateTime.UtcNow), (_, v) => v.Since < DateTime.UtcNow.AddMinutes(-1) ? (1, DateTime.UtcNow) : (v.N + 1, v.Since));
        if (h.N > 30) return [];
        return await distance.SuggestAsync(q ?? "");
    }
}

[ApiController]
[Route("api/admin/transfers")]
[Authorize(Roles = "Admin")]
public class AdminTransfersController(TransferRequestService svc) : ControllerBase
{
    [HttpGet("settings")] public Task<TransferSettingsDto> Settings() => svc.SettingsAsync();
    [HttpPut("settings")] public async Task<TransferSettingsDto> Save(TransferSettingsUpdate u) { await svc.SaveSettingsAsync(u); return await svc.SettingsAsync(); }
    [HttpGet("requests")] public Task<List<TransferRequestDto>> Requests() => svc.AdminListAsync();
}
