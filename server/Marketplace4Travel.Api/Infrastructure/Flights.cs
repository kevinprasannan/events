using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// ---------------- Settings and contracts ----------------

public enum FlightPublicMode { Off = 0, LoginToSee = 1, Prices = 2 }
public enum FlightApiMode { Off = 0, Simulated = 1, Custom = 2 }

/// <summary>Admin switches for flight search. ApiKey is write-only (never returned); ApiKeySet tells the admin one is stored.</summary>
public record FlightSettingsDto(
    bool Enabled, bool RoundTripFares, bool SeparateLegs, bool MultiCity, bool PortalSearch, FlightPublicMode PublicMode, int MaxPassengers,
    FlightApiMode ApiMode, string ApiLabel, string? ApiUrl, string? ApiKeyHeader, bool ApiKeySet, string? ApiKey,
    string? ListPath, Dictionary<string, string> FieldPaths, decimal ApiMarkupPercent, bool ApiForPublic);

/// <summary>What the search screens need to know (safe for anyone).</summary>
public record FlightOptionsDto(bool Enabled, bool RoundTripFares, bool SeparateLegs, bool MultiCity, bool PortalSearch, FlightPublicMode PublicMode, int MaxPassengers);

public record FlightLegQuery(string From, string To, DateTime Date);
public record FlightSearchRequest(string TripType, List<FlightLegQuery> Legs, int Adults, int Children, int Infants, string? Cabin);

public record FlightOfferDto(
    string OfferId, string Source, string? SellerName, int? SellerId, decimal? Price, decimal? Total, string Currency,
    string How, bool Instant, string Label, string? Baggage, string? Refund, string? FareType, string Cabin, int? SeatsLeft,
    decimal? CreditAvailable, string? Access, int? InventoryId, int? SeatsTotal = null, bool Low = false, TrustBadgesDto? Trust = null) { public string? Tier { get; init; } }

/// <param name="Legs">Connecting flights (26 Nov 2026): every flight of the journey with its layover; null = non-stop or only a stops count (API fares).</param>
public record FlightSegmentDto(string? Airline, string? Code, string? FlightNumber, string? Aircraft, string From, string To, string? FromName, string? ToName,
    DateTime Date, string? Depart, string? Arrive, int ArrivalDayOffset, int? DurationMin, string Stops, List<FlightLeg>? Legs = null);

public record FlightDto(string Key, FlightSegmentDto Out, FlightSegmentDto? Back, List<FlightOfferDto> Offers);
public record FlightLegResultDto(int Index, string From, string To, DateTime Date, List<FlightDto> Flights);
public record FlightSearchResultDto(string TripType, List<FlightLegResultDto> Legs, List<FlightDto> RoundTrips, bool PricesHidden, bool CanBook,
    string? Message, FlightOptionsDto Options, int More = 0, bool Teaser = false);

public record FlightRouteDto(string From, string To, string? FromName, string? ToName, List<DateTime> Dates, int Seats);

public record FlightBookLeg(string OfferId, DateTime Date);
public record FlightBookRequest(List<FlightBookLeg> Legs, int Adults, int Children, int Infants, List<TravellerDto>? Travellers,
    string? CustomerName, string? CustomerPhone, string? Notes, bool PayOnCredit);
public record FlightBookResultDto(string Kind, string Reference, string Status, string Title, string? Seller, decimal Total, string Currency, string Message);

public record FlightEnquiryDto(int Id, string Reference, string Status, string Source, string Flight, string From, string To, DateTime TravelDate,
    int Adults, int Children, int Infants, List<TravellerDto> Travellers, string? CustomerName, string? CustomerPhone, string? Notes,
    string Currency, decimal QuotedTotal, string? AdminNote, DateTime CreatedAt, DateTime UpdatedAt, AgentSummary? Agent, string? AgentPhone, string? AgentEmail);
public record FlightEnquiryUpdate(FlightEnquiryStatus Status, string? Note);

/// <summary>An offer from the live airline API, sealed so the client can't change the price when it asks to book.</summary>
public record ApiOffer(string Airline, string? FlightNumber, string? Aircraft, string From, string To, DateTime Date, string? Depart, string? Arrive,
    int? DurationMin, string Stops, string? Baggage, string? Refund, string Cabin, decimal Price, string Currency);

/// <summary>Who is searching: decides which listings are visible, which price applies, and whether booking is possible.</summary>
public abstract record FlightViewer
{
    /// <summary>An agent searching; IncludeOwn = also the agent's own stock (portal screens, 24 Nov 2026).</summary>
    public record Agent(int UserId, bool IncludeOwn = false) : FlightViewer;
    public record Portal(ChannelContext Ctx, bool PricesHidden) : FlightViewer;
    public record Public(bool PricesHidden) : FlightViewer;
}

/// <summary>
/// Flight search across sellers' airline listings (plus, when admin switches it on, a live airline API).
/// The same flight from several sellers is grouped so buyers can compare. Prices are always the searcher's own:
/// an agent's customer-type price, a portal's marked-up price, or the Open price for the public.
/// </summary>
public partial class FlightService(AppDbContext db, MarketService market, ChannelService channels, IHttpClientFactory http,
    IDataProtectionProvider protection, NotificationService notify, ILogger<FlightService> log, IHostEnvironment env, SupplierApiService supplierApis, ListingExpiryService expiry)
{
    private IDataProtector Sealer => protection.CreateProtector("flight-offers");
    private IDataProtector KeyProtector => protection.CreateProtector("flight-api-key");

    public static readonly string[] ApiFields = ["airline", "flightNumber", "aircraft", "departTime", "arriveTime", "duration", "stops", "price", "currency", "baggage", "refundable"];

    // ---------------- Settings ----------------

    public async Task<FlightSettingsDto> GetSettingsAsync()
    {
        var all = await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("flights.")).ToDictionaryAsync(s => s.Key, s => s.Value);
        string S(string k, string d) => all.TryGetValue("flights." + k, out var v) ? v : d;
        bool B(string k, bool d) => S(k, d ? "true" : "false") == "true";
        var fields = ApiFields.ToDictionary(f => f, f => S("api.field." + f, ""));
        return new FlightSettingsDto(B("enabled", true), B("roundTripFares", true), B("separateLegs", true), B("multiCity", true), B("portalSearch", true),
            Enum.TryParse<FlightPublicMode>(S("publicMode", "Prices"), out var pm) ? pm : FlightPublicMode.Prices,
            int.TryParse(S("maxPassengers", "9"), out var mp) ? mp : 9,
            ApiMode(S("api.mode", env.IsDevelopment() ? "Simulated" : "Off")),
            S("api.label", "Direct airline NDC"), Null(S("api.url", "")), Null(S("api.keyHeader", "")), S("api.key", "").Length > 0, null,
            Null(S("api.listPath", "")), fields,
            decimal.TryParse(S("api.markup", "0"), NumberStyles.Number, CultureInfo.InvariantCulture, out var mk) ? mk : 0, B("api.public", true));
    }

    /// <summary>The simulated airline feed is test data: never used on a real server, even if it was saved.</summary>
    private FlightApiMode ApiMode(string saved)
    {
        var m = Enum.TryParse<FlightApiMode>(saved, out var x) ? x : FlightApiMode.Off;
        return m == FlightApiMode.Simulated && !env.IsDevelopment() ? FlightApiMode.Off : m;
    }

    public async Task<FlightOptionsDto> OptionsAsync()
    {
        var s = await GetSettingsAsync();
        return new FlightOptionsDto(s.Enabled, s.RoundTripFares, s.SeparateLegs, s.MultiCity, s.PortalSearch, s.PublicMode, s.MaxPassengers);
    }

    public async Task SaveSettingsAsync(FlightSettingsDto s)
    {
        if (s.MaxPassengers is < 1 or > 20) throw new AppException("Max passengers must be between 1 and 20.");
        if (s.ApiMode == FlightApiMode.Simulated && !env.IsDevelopment()) throw new AppException("The simulated airline feed is for testing only and can't be used on the live site.");
        if (s.ApiMarkupPercent is < 0 or > 50) throw new AppException("API markup must be between 0% and 50%.");
        if (s.ApiMode == FlightApiMode.Custom)
        {
            if (string.IsNullOrWhiteSpace(s.ApiUrl) || !Uri.TryCreate(s.ApiUrl.Replace("{", "").Replace("}", ""), UriKind.Absolute, out var u) || u.Scheme is not ("https" or "http") || (u.Scheme == "http" && !env.IsDevelopment()))
                throw new AppException("Enter the API address (https://…), with {from}, {to} and {date} where the search values go.");
            if (string.IsNullOrWhiteSpace(s.FieldPaths.GetValueOrDefault("price"))) throw new AppException("Tell us where the price is in each result (price path).");
        }
        var values = new Dictionary<string, string>
        {
            ["flights.enabled"] = s.Enabled ? "true" : "false", ["flights.roundTripFares"] = s.RoundTripFares ? "true" : "false",
            ["flights.separateLegs"] = s.SeparateLegs ? "true" : "false", ["flights.multiCity"] = s.MultiCity ? "true" : "false",
            ["flights.portalSearch"] = s.PortalSearch ? "true" : "false", ["flights.publicMode"] = s.PublicMode.ToString(),
            ["flights.maxPassengers"] = s.MaxPassengers.ToString(CultureInfo.InvariantCulture),
            ["flights.api.mode"] = s.ApiMode.ToString(), ["flights.api.label"] = string.IsNullOrWhiteSpace(s.ApiLabel) ? "Airline API" : s.ApiLabel.Trim(),
            ["flights.api.url"] = s.ApiUrl?.Trim() ?? "", ["flights.api.keyHeader"] = s.ApiKeyHeader?.Trim() ?? "", ["flights.api.listPath"] = s.ListPath?.Trim() ?? "",
            ["flights.api.markup"] = s.ApiMarkupPercent.ToString(CultureInfo.InvariantCulture), ["flights.api.public"] = s.ApiForPublic ? "true" : "false",
        };
        foreach (var f in ApiFields) values["flights.api.field." + f] = s.FieldPaths.GetValueOrDefault(f)?.Trim() ?? "";
        if (s.ApiKey != null) values["flights.api.key"] = s.ApiKey.Trim().Length == 0 ? "" : KeyProtector.Protect(s.ApiKey.Trim());

        var existing = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values)
            if (existing.TryGetValue(k, out var row)) row.Value = v;
            else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
    }

    private async Task<string?> ApiKeyAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == "flights.api.key").Select(s => s.Value).FirstOrDefaultAsync();
        if (string.IsNullOrEmpty(v)) return null;
        try { return KeyProtector.Unprotect(v); } catch { return null; }
    }

    // ---------------- Search ----------------

    /// <summary>A listing the viewer may book, with how they book it and a price function (date, quantity, nights, rate-card choice).</summary>
    internal record Candidate(Inventory Inv, Inventory Stock, DateTime? Start, DateTime? End, bool Calendar, string? SellerName, int? SellerId,
        string How, bool Instant, decimal? Credit, string? Access, Func<DateTime, int, int?, RateSelection?, Task<decimal?>> Price, CustomerTier? Tier = null);

    public async Task<FlightSearchResultDto> SearchAsync(FlightViewer viewer, FlightSearchRequest req)
    {
        var s = await GetSettingsAsync();
        var options = new FlightOptionsDto(s.Enabled, s.RoundTripFares, s.SeparateLegs, s.MultiCity, s.PortalSearch, s.PublicMode, s.MaxPassengers);
        if (!s.Enabled) throw new AppException("Flight search is switched off.", 404);
        var trip = req.TripType switch { "Return" => "Return", "MultiCity" => "MultiCity", _ => "OneWay" };
        if (trip == "MultiCity" && !s.MultiCity) throw new AppException("Multi-city search is not available.");
        var legs = (req.Legs ?? []).Select(l => new FlightLegQuery(Code(l.From) ?? "", Code(l.To) ?? "", l.Date.Date)).ToList();
        var need = trip switch { "OneWay" => 1, "Return" => 2, _ => 0 };
        if (need > 0) legs = legs.Take(need).ToList();
        if (legs.Count == 0 || (need > 0 && legs.Count < need) || legs.Count > 6) throw new AppException(trip == "Return" ? "Choose the onward and return dates." : "Add the flights to search.");
        if (legs.Any(l => l.From.Length != 3 || l.To.Length != 3)) throw new AppException("Choose a From and To airport (3-letter code).");
        if (legs.Any(l => l.From == l.To)) throw new AppException("From and To can't be the same airport.");
        var today = DateTime.UtcNow.Date;
        if (legs.Any(l => l.Date < today)) throw new AppException("Travel dates can't be in the past.");
        for (var k = 1; k < legs.Count; k++) if (legs[k].Date < legs[k - 1].Date) throw new AppException("Each flight must be on or after the one before it.");
        var adults = Math.Max(1, req.Adults); var children = Math.Max(0, req.Children); var infants = Math.Max(0, req.Infants);
        if (adults + children > s.MaxPassengers) throw new AppException($"Search for up to {s.MaxPassengers} passengers. For bigger groups, send a group request.");
        if (infants > adults) throw new AppException("Each infant needs an adult.");
        var seats = adults + children; // infants travel on a lap
        var cabin = string.IsNullOrWhiteSpace(req.Cabin) ? "Economy" : req.Cabin.Trim();

        var pool = await CandidatesAsync(viewer);
        var pricesHidden = viewer is FlightViewer.Portal { PricesHidden: true } or FlightViewer.Public { PricesHidden: true };
        var canBook = viewer is FlightViewer.Agent || viewer is FlightViewer.Portal { PricesHidden: false };

        // One-way seller listings per leg (plus API offers).
        var apiAllowed = s.ApiMode != FlightApiMode.Off && viewer switch { FlightViewer.Agent => true, FlightViewer.Public => s.ApiForPublic, _ => false };
        var separate = trip != "Return" || s.SeparateLegs;
        var legResults = new List<FlightLegResultDto>();
        if (separate)
        {
            for (var k = 0; k < legs.Count; k++)
            {
                var l = legs[k];
                var offers = new List<(FlightSegmentDto Seg, FlightOfferDto Offer)>();
                foreach (var c in pool.Where(c => Matches(c, l.From, l.To, l.Date, cabin) && !IsRoundTrip(c.Inv)))
                {
                    if (!await expiry.IsOpenAsync(c.Stock, l.Date)) continue; // past the stop-sale time
                    var o = await OfferAsync(c, l.Date, seats, pricesHidden);
                    if (o != null) offers.Add((Segment(c.Inv, l.From, l.To, l.Date), o));
                }
                if (apiAllowed && PlatformRole.HandlesServiceIssues)
                    foreach (var a in await ApiSearchAsync(s, l, adults, children, infants, cabin))
                        offers.Add((ApiSegment(a), ApiOfferDto(a, s.ApiLabel, seats, pricesHidden)));
                // Sellers' own supplier APIs (e.g. JCP series fares): handshake buyers, or every agent when the seller opened them.
                if (viewer is FlightViewer.Agent agent)
                    offers.AddRange(await supplierApis.FlightOffersAsync(agent.UserId, l.From, l.To, l.Date, adults, children, infants, cabin, pricesHidden));
                legResults.Add(new FlightLegResultDto(k, l.From, l.To, l.Date, Group(offers)));
            }
        }

        // Round-trip fares: one listing covering onward and return.
        var roundTrips = new List<FlightDto>();
        if (trip == "Return" && s.RoundTripFares)
        {
            var (o, r) = (legs[0], legs[1]);
            var offers = new List<(FlightSegmentDto Seg, FlightOfferDto Offer, FlightSegmentDto Back)>();
            foreach (var c in pool.Where(c => IsRoundTrip(c.Inv) && Matches(c, o.From, o.To, o.Date, cabin) && (c.End?.Date == r.Date || c.Calendar)))
            {
                if (!await expiry.IsOpenAsync(c.Stock, o.Date)) continue;
                var offer = await OfferAsync(c, o.Date, seats, pricesHidden);
                if (offer != null) offers.Add((Segment(c.Inv, o.From, o.To, o.Date), offer, ReturnSegment(c.Inv, r.From, r.To, r.Date)));
            }
            roundTrips = offers.GroupBy(x => $"{GroupKey(x.Seg)}|{GroupKey(x.Back)}")
                .Select(g => new FlightDto(g.Key, g.First().Seg, g.First().Back, SortOffers(g.Select(x => x.Offer))))
                .OrderBy(f => f.Offers[0].Price ?? 0).ToList();
        }

        string? message = null;
        if (legResults.All(l => l.Flights.Count == 0) && roundTrips.Count == 0)
            message = "No flights found for these dates. Try another date, or send a group request to sellers on the network.";
        return new FlightSearchResultDto(trip, legResults, roundTrips, pricesHidden, canBook, message, options);
    }

    /// <summary>
    /// Routes with seats left on a future date, as the viewer may see them (same rules as the search). Feeds the From / To pickers,
    /// so buyers only choose routes that are actually on sale.
    /// </summary>
    public async Task<List<FlightRouteDto>> RoutesAsync(FlightViewer viewer)
    {
        var today = DateTime.UtcNow.Date;
        var routes = new Dictionary<(string, string), (string? FromName, string? ToName, HashSet<DateTime> Dates, int Seats)>();
        foreach (var c in await CandidatesAsync(viewer))
        {
            var from = Code(c.Inv.Origin); var to = Code(c.Inv.Destination);
            if (from == null || to == null || from == to) continue;
            var dates = new List<(DateTime Date, int Seats)>();
            if (c.Calendar)
                dates.AddRange(c.Stock.Rates.Where(r => !r.IsClosed && r.Date >= today && r.AvailableQuantity > 0).Select(r => (r.Date.Date, r.AvailableQuantity)));
            else if (c.Start?.Date >= today && c.Stock.AvailableQuantity > 0)
                dates.Add((c.Start.Value.Date, c.Stock.AvailableQuantity));
            if (dates.Count == 0) continue;
            if (!routes.TryGetValue((from, to), out var r0)) r0 = (Place(c.Inv.Origin), Place(c.Inv.Destination), new HashSet<DateTime>(), 0);
            foreach (var d in dates) r0.Dates.Add(d.Date);
            routes[(from, to)] = (r0.FromName, r0.ToName, r0.Dates, r0.Seats + dates.Sum(d => d.Seats));
            // A round-trip fare also covers the way back.
            if (IsRoundTrip(c.Inv) && (c.End ?? c.Start)?.Date >= today && !routes.ContainsKey((to, from)))
                routes[(to, from)] = (Place(c.Inv.Destination), Place(c.Inv.Origin), [(c.End ?? c.Start)!.Value.Date], 0);
        }
        return routes.Select(kv => new FlightRouteDto(kv.Key.Item1, kv.Key.Item2, kv.Value.FromName, kv.Value.ToName, kv.Value.Dates.OrderBy(d => d).Take(60).ToList(), kv.Value.Seats))
            .OrderBy(r => r.From).ThenBy(r => r.To).ToList();
    }

    internal async Task<List<Candidate>> CandidatesAsync(FlightViewer viewer, InventoryCategory category = InventoryCategory.Airline)
    {
        var list = new List<Candidate>();
        if (!Products.IsActive(category)) return list; // events-only platform (Domain/Products.cs)
        switch (viewer)
        {
            case FlightViewer.Agent a:
            {
                var items = await market.VisibleTo(a.UserId, await market.MarketOf(a.UserId)).Include(i => i.Seller).Include(i => i.Rates)
                    .Where(i => i.Category == category).ToListAsync();
                var conns = await market.ConnectionsAsBuyer(a.UserId);
                foreach (var i in items)
                {
                    var rv = await market.ResaleViewAsync(i);
                    if (i.IsResale && rv == null) continue;
                    var c = conns.GetValueOrDefault(i.SellerId);
                    var access = MarketService.AccessFor(a.UserId, i, c);
                    if (!MarketService.CanRequest(i, access)) continue;
                    var accepted = c?.Status == ConnectionStatus.Accepted ? c : null;
                    var tier = MarketService.TierFor(accepted, false);
                    var instant = accepted != null && i.BookingMode == BookingMode.Online;
                    var how = instant ? "Online" : i.BookingMode == BookingMode.Offline ? "Offline" : "Request";
                    list.Add(new Candidate(i, rv?.Chain.Root ?? i, rv?.Start ?? i.StartDate, rv?.End ?? i.EndDate, rv?.UseRateCalendar ?? i.UseRateCalendar,
                        i.Seller.AgencyName, i.SellerId, how, instant, accepted?.CreditAvailable, access,
                        (d, n, nights, rate) => QuotePrice(i, tier, accepted, d, n, null, nights, rate), accepted != null ? tier : null));
                }
                if (a.IncludeOwn)
                {
                    // The agency's own stock: in-house booking at its own ("Mine") price, confirmed at once.
                    var mine = await db.Inventories.Include(i => i.Seller).Include(i => i.Rates)
                        .Where(i => i.SellerId == a.UserId && i.Category == category && i.Status == InventoryStatus.Active && i.SupplierConnectionId == null && i.SourceInventoryId == null && i.IssuedForId == null)
                        .ToListAsync();
                    var ownTier = MarketService.TierFor(null, true);
                    foreach (var i in mine)
                        list.Add(new Candidate(i, i, i.StartDate, i.EndDate, i.UseRateCalendar, i.Seller.AgencyName, i.SellerId, "Own", true, null, "own",
                            (d, n, nights, rate) => QuotePrice(i, ownTier, null, d, n, null, nights, rate), CustomerTier.Own));
                }
                break;
            }
            case FlightViewer.Portal p:
            {
                var portal = p.Ctx.Portal!;
                foreach (var e in (await channels.CatalogAsync(p.Ctx.OwnerId, portal.IncludeOwnInventory, portal.IncludeSupplierContent, p.Ctx.Channel, only: p.Ctx.Only)).Where(e => e.Inv.Category == category))
                {
                    var tier = MarketService.TierFor(e.Conn, e.Conn == null);
                    var instant = e.Conn == null || e.Inv.BookingMode == BookingMode.Online;
                    var markup = p.Ctx.Markup;
                    list.Add(new Candidate(e.Inv, e.Inv, e.Inv.StartDate, e.Inv.EndDate, e.Inv.UseRateCalendar, null, null,
                        instant ? "Online" : "Request", instant, null, null, (d, n, nights, rate) => QuotePrice(e.Inv, tier, e.Conn, d, n, markup, nights, rate)));
                }
                break;
            }
            case FlightViewer.Public:
            {
                var today = DateTime.UtcNow.Date;
                var items = await db.Inventories.AsNoTracking().Include(i => i.Seller).Include(i => i.Rates)
                    .Where(i => i.Category == category && i.Status == InventoryStatus.Active && i.Visibility == Visibility.Marketplace && !i.TrustHold &&
                                i.Seller.Status == AccountStatus.Active && i.SourceInventoryId == null && (i.EndDate == null || i.EndDate >= today))
                    .ToListAsync();
                foreach (var i in items)
                    list.Add(new Candidate(i, i, i.StartDate, i.EndDate, i.UseRateCalendar, null, null, i.BookingMode == BookingMode.Online ? "Online" : "Request",
                        false, null, null, (d, n, nights, rate) => QuotePrice(i, CustomerTier.Open, null, d, n, null, nights, rate)));
                break;
            }
        }
        return list;
    }

    private async Task<decimal?> QuotePrice(Inventory inv, CustomerTier tier, Connection? conn, DateTime date, int seats, (MarkupType Type, decimal Value)? markup, int? nights = null, RateSelection? rate = null)
    {
        try
        {
            var q = await market.QuoteAsync(inv, tier, conn, date, nights, seats, rate);
            var unit = q.UnitNet + q.UnitMarkup;
            return markup == null ? unit : ChannelService.ApplyMarkup(unit, markup.Value.Type, markup.Value.Value);
        }
        catch (AppException) { return null; } // not enough seats, closed date, broken chain
    }

    private static bool Matches(Candidate c, string from, string to, DateTime date, string cabin)
    {
        if (Code(c.Inv.Origin) != from || Code(c.Inv.Destination) != to) return false;
        var listingCabin = Attr(c.Inv, "cabinClass") ?? "Economy";
        if (!string.Equals(listingCabin, cabin, StringComparison.OrdinalIgnoreCase)) return false;
        if (c.Calendar) return (c.Start == null || c.Start.Value.Date <= date) && (c.End == null || c.End.Value.Date >= date);
        return c.Start?.Date == date;
    }

    private static bool IsRoundTrip(Inventory i) => string.Equals(Attr(i, "tripType"), "Round trip", StringComparison.OrdinalIgnoreCase);

    private static async Task<FlightOfferDto?> OfferAsync(Candidate c, DateTime date, int seats, bool hidePrice)
    {
        var unit = await c.Price(date, seats, null, null);
        if (unit == null) return null;
        var i = c.Inv;
        var fare = Attr(i, "fareType");
        var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : c.How == "Offline" ? "Seller confirms" : "Request";
        var rate = c.Calendar ? c.Stock.Rates.FirstOrDefault(r => r.Date == date) : null;
        var seatsLeft = c.Calendar ? rate?.AvailableQuantity : c.Stock.AvailableQuantity;
        var seatsTotal = c.Calendar ? rate?.TotalQuantity : c.Stock.TotalQuantity;
        var low = seatsLeft != null && seatsTotal != null && StockRules.IsLow(seatsLeft.Value, seatsTotal.Value, c.Stock.LowStockAlert);
        return new FlightOfferDto($"inv:{i.Id}", "Seller", c.SellerName, c.SellerId, hidePrice ? null : unit, hidePrice ? null : unit * seats, i.Currency,
            c.How, c.Instant, $"{fare ?? "Seller fare"} · {label}", Attr(i, "baggage"), Attr(i, "refundable"), fare, Attr(i, "cabinClass") ?? "Economy",
            seatsLeft, c.Credit, c.Access, i.Id, seatsTotal, low) with { Tier = c.Tier?.ToString() };
    }

    private static List<FlightOfferDto> SortOffers(IEnumerable<FlightOfferDto> offers) =>
        offers.OrderBy(o => o.Price ?? decimal.MaxValue).ThenByDescending(o => o.Instant).ToList();

    private static List<FlightDto> Group(List<(FlightSegmentDto Seg, FlightOfferDto Offer)> offers) =>
        offers.GroupBy(x => GroupKey(x.Seg))
            .Select(g => new FlightDto(g.Key, g.OrderBy(x => x.Offer.Source == "Seller" ? 0 : 1).First().Seg, null, SortOffers(g.Select(x => x.Offer))))
            .OrderBy(f => f.Offers[0].Price ?? 0).ThenBy(f => f.Out.Depart).ToList();

    private static string GroupKey(FlightSegmentDto s) =>
        string.IsNullOrWhiteSpace(s.FlightNumber) ? $"{s.Airline}|{s.From}{s.To}|{s.Date:yyyyMMdd}|{s.Depart}|{Guid.NewGuid():N}"
            // A connecting journey is its own flight: the same first flight number non-stop (or via elsewhere) is not grouped with it.
            : $"{Regex.Replace(s.Legs is { Count: > 1 } l ? string.Join("+", l.Select(x => x.FlightNumber)) : s.FlightNumber, @"\s", "").ToUpperInvariant()}|{s.Date:yyyyMMdd}";

    private static FlightSegmentDto Segment(Inventory i, string from, string to, DateTime date)
    {
        var dep = Time(Attr(i, "departureTime")); var arr = Time(Attr(i, "arrivalTime"));
        var fn = Attr(i, "flightNumber");
        // Older listings without a typed day change / duration: worked out from both airports' time zones (GMT based).
        var t = Attr(i, "arrivalDayOffset") == null || Attr(i, "duration") == null ? FlightMaster.Timing(i.Origin, i.Destination, date, dep, arr) : null;
        return new FlightSegmentDto(Attr(i, "airline"), CarrierCode(fn), fn, Attr(i, "aircraft"), from, to, Place(i.Origin), Place(i.Destination), date, dep, arr,
            Attr(i, "arrivalDayOffset") == null && t != null ? t.ArrivalDayOffset : Offset(dep, arr, Attr(i, "arrivalDayOffset")),
            Minutes(Attr(i, "duration")) ?? t?.Minutes, Attr(i, "stops") ?? "Non-stop", FlightMaster.ParseLegs(i.AttributesJson));
    }

    private static FlightSegmentDto ReturnSegment(Inventory i, string from, string to, DateTime date)
    {
        var dep = Time(Attr(i, "returnDepartureTime")); var arr = Time(Attr(i, "returnArrivalTime"));
        var fn = Attr(i, "returnFlightNumber");
        return new FlightSegmentDto(Attr(i, "airline"), CarrierCode(fn), fn, Attr(i, "aircraft"), from, to, Place(i.Destination), Place(i.Origin), date, dep, arr,
            Offset(dep, arr, Attr(i, "returnArrivalDayOffset")), Minutes(Attr(i, "returnDuration") ?? Attr(i, "duration")),
            Attr(i, "returnStops") ?? (FlightMaster.ParseLegs(i.AttributesJson) != null ? "Non-stop" : Attr(i, "stops")) ?? "Non-stop", FlightMaster.ParseLegs(i.AttributesJson, FlightMaster.ReturnLegsKey));
    }

    // ---------------- Live airline API ----------------

    private async Task<List<ApiOffer>> ApiSearchAsync(FlightSettingsDto s, FlightLegQuery leg, int adults, int children, int infants, string cabin)
    {
        try
        {
            var raw = s.ApiMode switch
            {
                FlightApiMode.Simulated => Simulate(leg, cabin),
                FlightApiMode.Custom => await CustomAsync(s, leg, adults, children, infants, cabin),
                _ => [],
            };
            var factor = 1 + s.ApiMarkupPercent / 100m;
            return raw.Select(o => o with { Price = Math.Round(o.Price * factor, 0) }).ToList();
        }
        catch (Exception ex)
        {
            // A broken airline API must never break seller results.
            log.LogWarning(ex, "Flight API search failed for {From}-{To}", leg.From, leg.To);
            return [];
        }
    }

    /// <summary>Calls the admin's flight API once with a sample search, for the "Test" button.</summary>
    public async Task<object> TestApiAsync(string from, string to, DateTime date)
    {
        var s = await GetSettingsAsync();
        if (s.ApiMode == FlightApiMode.Off) throw new AppException("The airline API is switched off.");
        var leg = new FlightLegQuery(Code(from) ?? "DEL", Code(to) ?? "DXB", date.Date);
        var offers = s.ApiMode == FlightApiMode.Simulated ? Simulate(leg, "Economy") : await CustomAsync(s, leg, 1, 0, 0, "Economy");
        return new { count = offers.Count, sample = offers.Take(5) };
    }

    private async Task<List<ApiOffer>> CustomAsync(FlightSettingsDto s, FlightLegQuery leg, int adults, int children, int infants, string cabin)
    {
        var key = await ApiKeyAsync();
        var url = Regex.Replace(s.ApiUrl ?? "", @"\{(\w+)\}", m => Uri.EscapeDataString(m.Groups[1].Value.ToLowerInvariant() switch
        {
            "from" => leg.From, "to" => leg.To, "date" => leg.Date.ToString("yyyy-MM-dd"), "adults" => adults.ToString(),
            "children" => children.ToString(), "infants" => infants.ToString(), "cabin" => cabin.ToUpperInvariant().Replace(' ', '_'),
            "key" => key ?? "", _ => m.Value,
        }));
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrWhiteSpace(s.ApiKeyHeader) && key != null) req.Headers.TryAddWithoutValidation(s.ApiKeyHeader, key);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        using var res = await http.CreateClient("priceapi").SendAsync(req, cts.Token);
        var body = await res.Content.ReadAsStringAsync(cts.Token);
        if (!res.IsSuccessStatusCode) throw new AppException($"The airline API answered {(int)res.StatusCode}.");
        using var doc = JsonDocument.Parse(body);
        string? F(JsonElement el, string field) { var p = s.FieldPaths.GetValueOrDefault(field); return string.IsNullOrWhiteSpace(p) ? null : JsonPath.Strings(el, p).FirstOrDefault(); }
        var list = new List<ApiOffer>();
        foreach (var el in JsonPath.Elements(doc.RootElement, s.ListPath ?? "").Take(60))
        {
            if (!decimal.TryParse(F(el, "price"), NumberStyles.Number, CultureInfo.InvariantCulture, out var price) || price <= 0) continue;
            var stops = F(el, "stops");
            list.Add(new ApiOffer(F(el, "airline") ?? "Airline", F(el, "flightNumber"), F(el, "aircraft"), leg.From, leg.To, leg.Date,
                Time(F(el, "departTime")), Time(F(el, "arriveTime")), Minutes(F(el, "duration")),
                int.TryParse(stops, out var n) ? (n == 0 ? "Non-stop" : n == 1 ? "1 stop" : $"{n} stops") : stops ?? "Non-stop",
                F(el, "baggage"), F(el, "refundable"), cabin, price, (F(el, "currency") ?? "INR").ToUpperInvariant()));
        }
        return list;
    }

    private static readonly (string Airline, string Code, string Aircraft)[] SimAirlines =
        [("IndiGo", "6E", "Airbus A321neo"), ("Air India", "AI", "Boeing 787-8"), ("Air India Express", "IX", "Boeing 737 MAX 8"), ("Emirates", "EK", "Boeing 777-300ER"), ("flydubai", "FZ", "Boeing 737 MAX 8"), ("Akasa Air", "QP", "Boeing 737 MAX 8")];

    /// <summary>Development stand-in for a live airline feed: steady, believable offers per route and date (no network).</summary>
    private static List<ApiOffer> Simulate(FlightLegQuery leg, string cabin)
    {
        var pair = string.CompareOrdinal(leg.From, leg.To) < 0 ? leg.From + leg.To : leg.To + leg.From; // same fares both ways
        var seed = Math.Abs(StableHash(pair));
        var dirSeed = Math.Abs(StableHash(leg.From + leg.To));
        var day = Math.Abs(StableHash(leg.Date.ToString("yyyyMMdd")));
        var basePrice = 4000 + seed % 14000;
        var cabinFactor = cabin switch { "Business" => 3.2m, "First" => 5m, "Premium Economy" => 1.6m, _ => 1m };
        var list = new List<ApiOffer>();
        for (var k = 0; k < 3; k++)
        {
            var a = SimAirlines[(seed + k * 2) % SimAirlines.Length];
            var depMin = (300 + (dirSeed + k * 377) % 1080) / 5 * 5;
            var dur = 90 + (seed % 200) + k * 15;
            var arrMin = depMin + dur;
            var price = Math.Round((basePrice + (day + k * 911) % 3000) * cabinFactor * (k == 0 ? 0.95m : 1 + k * 0.08m), 0);
            list.Add(new ApiOffer(a.Airline, $"{a.Code} {1000 + (dirSeed + k * 131) % 8000}", a.Aircraft, leg.From, leg.To, leg.Date,
                $"{depMin / 60:00}:{depMin % 60:00}", $"{arrMin / 60 % 24:00}:{arrMin % 60:00}", dur, k == 2 ? "1 stop" : "Non-stop",
                k == 1 ? "25 kg + 7 kg cabin" : "20 kg + 7 kg cabin", k == 1 ? "Refundable with fee" : "Non-refundable", cabin, price, "INR"));
        }
        return list;
    }

    private static int StableHash(string s) { unchecked { var h = 23; foreach (var ch in s) h = h * 31 + ch; return h & 0x7fffffff; } }

    private static FlightSegmentDto ApiSegment(ApiOffer a) =>
        new(a.Airline, CarrierCode(a.FlightNumber), a.FlightNumber, a.Aircraft, a.From, a.To, null, null, a.Date, a.Depart, a.Arrive, Offset(a.Depart, a.Arrive, null), a.DurationMin, a.Stops);

    private FlightOfferDto ApiOfferDto(ApiOffer a, string label, int seats, bool hidePrice) =>
        new("api:" + Sealer.Protect(JsonSerializer.Serialize(a)), "Api", label, null, hidePrice ? null : a.Price, hidePrice ? null : a.Price * seats, a.Currency,
            "Request", false, $"{label} · Request", a.Baggage, a.Refund, null, a.Cabin, null, null, null, null);

    private ApiOffer OpenApiOffer(string offerId)
    {
        try { return JsonSerializer.Deserialize<ApiOffer>(Sealer.Unprotect(offerId[4..]))!; }
        catch { throw new AppException("This fare has expired. Please search again."); }
    }

    // ---------------- Booking (agents) ----------------

    /// <summary>
    /// Books every chosen flight for an agent. Seller fares become normal marketplace bookings (on credit or as a request);
    /// airline-API fares become a request to the platform team. Everything is checked before anything is created.
    /// </summary>
    public async Task<List<FlightBookResultDto>> BookAsync(int agentId, FlightBookRequest req)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) throw new AppException("Flight search is switched off.", 404);
        if (req.Legs == null || req.Legs.Count == 0 || req.Legs.Count > 6) throw new AppException("Choose the flights to book.");
        var adults = Math.Max(1, req.Adults); var children = Math.Max(0, req.Children); var infants = Math.Max(0, req.Infants);
        var seats = adults + children;
        if (seats > s.MaxPassengers) throw new AppException($"Book up to {s.MaxPassengers} passengers at a time.");
        var travellers = (req.Travellers ?? []).Where(t => !string.IsNullOrWhiteSpace(t.Name)).ToList();
        if (travellers.Count < seats + infants) throw new AppException("Enter the name of every passenger.");
        var paxNote = $"Passengers: {adults} adult(s){(children > 0 ? $", {children} child(ren)" : "")}{(infants > 0 ? $", {infants} infant(s) on lap" : "")}.";
        var notes = string.Join(" ", new[] { paxNote, req.Notes?.Trim() }.Where(x => !string.IsNullOrEmpty(x)));

        // 1. Check every leg first, so nothing is half-booked when one fare has gone.
        var plan = new List<(FlightBookLeg Leg, Inventory? Inv, bool PayDirect, ApiOffer? Api, RateSelection? Rate)>();
        var conns = await market.ConnectionsAsBuyer(agentId);
        foreach (var leg in req.Legs)
        {
            if (leg.OfferId.StartsWith("api:"))
            {
                if (s.ApiMode == FlightApiMode.Off) throw new AppException("Airline API fares are not available right now.");
                plan.Add((leg, null, false, OpenApiOffer(leg.OfferId), null));
                continue;
            }
            if (leg.OfferId.StartsWith(SupplierApiService.OptionPrefix))
            {
                // A seller's supplier-API fare: checked live with the supplier now, then booked like a listing (credit or request).
                var (apiInv, option, seal) = await supplierApis.RecheckAsync(leg.OfferId, agentId, adults, children, infants);
                var hs = conns.GetValueOrDefault(apiInv.SellerId);
                var acceptedHs = hs?.Status == ConnectionStatus.Accepted ? hs : null;
                var direct = !(req.PayOnCredit && acceptedHs != null);
                var rateSel = new RateSelection(option);
                var aq = await market.QuoteAsync(apiInv, MarketService.TierFor(acceptedHs, apiInv.SellerId == agentId), acceptedHs, seal.Date, null, seats, rateSel);
                _ = aq; // not enough credit: sent as a request by MarketService (24 Nov 2026)
                plan.Add((leg with { Date = seal.Date }, apiInv, direct, null, rateSel));
                continue;
            }
            if (!leg.OfferId.StartsWith("inv:") || !int.TryParse(leg.OfferId[4..], out var id)) throw new AppException("Unknown fare. Please search again.");
            // The agency's own fare (24 Nov 2026: own stock on Buy): an in-house booking for itself or a walk-in customer.
            var own = await db.Inventories.AnyAsync(i => i.Id == id && i.SellerId == agentId && i.Status == InventoryStatus.Active);
            if (!own && !await market.CanSeeAsync(agentId, id)) throw new AppException("This fare is no longer available.", 404);
            var inv = await db.Inventories.FirstAsync(i => i.Id == id);
            if (own) { plan.Add((leg, inv, false, null, null)); continue; }
            var c = conns.GetValueOrDefault(inv.SellerId);
            if (!MarketService.CanRequest(inv, MarketService.AccessFor(agentId, inv, c))) throw new AppException($"{inv.Title} is not open for booking.");
            var accepted = c?.Status == ConnectionStatus.Accepted ? c : null;
            var payDirect = !(req.PayOnCredit && accepted != null);
            // Not enough credit: no longer refused; the booking goes as a request, paid separately once the seller accepts (MarketService, 24 Nov 2026).
            plan.Add((leg, inv, payDirect, null, null));
        }

        // 2. Create the bookings and requests.
        var results = new List<FlightBookResultDto>();
        foreach (var p in plan)
        {
            if (p.Api != null)
            {
                var e = await CreateEnquiryAsync(agentId, p.Api, s.ApiLabel, adults, children, infants, travellers, req.CustomerName, req.CustomerPhone, req.Notes);
                results.Add(new FlightBookResultDto("enquiry", e.Reference, "Requested", FlightTitle(p.Api), s.ApiLabel, e.QuotedTotal, e.Currency,
                    "Sent to the Marketplace4Travel team. They will confirm the fare and contact you."));
                continue;
            }
            var b = await market.CreateBookingAsync(agentId, new CreateBookingRequest(p.Inv!.Id, seats, p.Leg.Date.Date, travellers,
                req.CustomerName?.Trim(), req.CustomerPhone?.Trim(), notes, null, p.PayDirect, p.Rate));
            var seller = await db.Users.Where(u => u.Id == p.Inv.SellerId).Select(u => u.AgencyName).FirstAsync();
            var title = p.Rate != null ? b.ServiceDetails?.Split(" · ")[0] ?? p.Inv.Title : p.Inv.Title;
            results.Add(new FlightBookResultDto("booking", b.Reference, b.Status.ToString(), title, seller, b.TotalAmount, b.Currency,
                b.Status == BookingStatus.Confirmed ? "Confirmed." : b.OverCredit ? $"More than your credit with {seller}, so it was sent as a request. Once they accept, you pay it separately." : p.PayDirect ? $"Request sent to {seller}. They will contact you to agree payment and issue the ticket." : "Waiting for the seller to confirm."));
        }
        return results;
    }

    private static string FlightTitle(ApiOffer a) => $"{a.From} → {a.To} | {a.Airline}{(a.FlightNumber != null ? " " + a.FlightNumber : "")}";

    private async Task<FlightEnquiry> CreateEnquiryAsync(int? agentId, ApiOffer a, string source, int adults, int children, int infants,
        List<TravellerDto> travellers, string? name, string? phone, string? notes)
    {
        var e = new FlightEnquiry
        {
            Reference = $"FLQ{DateTime.UtcNow:yyMMdd}{Crypto.RandomCode(5)}", UserId = agentId, Source = source, OfferJson = JsonSerializer.Serialize(a),
            FlightLabel = FlightTitle(a) + (a.Depart != null ? $" · {a.Depart}" : ""), From = a.From, To = a.To, TravelDate = a.Date,
            Adults = adults, Children = children, Infants = infants, TravellersJson = Json.Serialize(travellers),
            CustomerName = name?.Trim(), CustomerPhone = phone?.Trim(), Notes = notes?.Trim(), Currency = a.Currency, QuotedTotal = a.Price * (adults + children),
        };
        db.FlightEnquiries.Add(e);
        await db.SaveChangesAsync();
        var agent = agentId == null ? "A visitor" : await db.Users.Where(u => u.Id == agentId).Select(u => u.AgencyName).FirstAsync();
        await notify.NotifyAdminsAsync("flight.enquiry", "New airline fare request",
            $"{e.Reference}: {agent} wants {e.FlightLabel} on {a.Date:dd MMM yyyy} for {adults + children} passenger(s), quoted {a.Currency} {e.QuotedTotal:N0}.", "/admin/flights?tab=requests");
        return e;
    }

    public static FlightEnquiryDto ToDto(FlightEnquiry e) => new(e.Id, e.Reference, e.Status.ToString(), e.Source, e.FlightLabel, e.From, e.To, e.TravelDate,
        e.Adults, e.Children, e.Infants, Json.Deserialize<List<TravellerDto>>(e.TravellersJson) ?? [], e.CustomerName, e.CustomerPhone, e.Notes,
        e.Currency, e.QuotedTotal, e.AdminNote, e.CreatedAt, e.UpdatedAt, e.User == null ? null : AgentSummary.From(e.User), e.User?.Phone, e.User?.Email);

    public async Task<FlightEnquiry> UpdateEnquiryAsync(int id, FlightEnquiryUpdate u)
    {
        var e = await db.FlightEnquiries.Include(x => x.User).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        e.Status = u.Status; e.AdminNote = string.IsNullOrWhiteSpace(u.Note) ? e.AdminNote : u.Note.Trim(); e.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        if (e.UserId != null)
            await notify.NotifyAsync(e.UserId.Value, "flight.enquiry", $"Fare request {e.Reference}: {u.Status}",
                $"{e.FlightLabel} on {e.TravelDate:dd MMM yyyy}. {e.AdminNote}".Trim(), "/app/flights?tab=requests");
        return e;
    }

    // ---------------- Helpers ----------------

    private static string? Null(string s) => string.IsNullOrWhiteSpace(s) ? null : s;

    internal static string? Attr(Inventory i, string key)
    {
        if (Json.ParseObject(i.AttributesJson) is not System.Text.Json.Nodes.JsonObject o || !o.TryGetPropertyValue(key, out var v) || v == null) return null;
        var s = v.ToString().Trim();
        return s.Length == 0 ? null : s;
    }

    /// <summary>"New Delhi (DEL)" or "del" → "DEL".</summary>
    public static string? Code(string? place)
    {
        if (string.IsNullOrWhiteSpace(place)) return null;
        var m = Regex.Match(place, @"\(([A-Za-z]{3})\)");
        if (m.Success) return m.Groups[1].Value.ToUpperInvariant();
        m = Regex.Match(place, @"^\s*([A-Za-z]{3})\s*$");
        return m.Success ? m.Groups[1].Value.ToUpperInvariant() : null;
    }

    internal static string? Place(string? place) => place == null ? null : Regex.Replace(place, @"\s*\([A-Za-z]{3}\)\s*", "").Trim() is { Length: > 0 } p ? p : null;

    private static string? CarrierCode(string? flightNumber)
    {
        if (string.IsNullOrWhiteSpace(flightNumber)) return null;
        var m = Regex.Match(flightNumber.Trim(), @"^([A-Z0-9]{2})\s*-?\s*\d", RegexOptions.IgnoreCase);
        return m.Success ? m.Groups[1].Value.ToUpperInvariant() : null;
    }

    private static string? Time(string? t)
    {
        if (string.IsNullOrWhiteSpace(t)) return null;
        var m = Regex.Match(t, @"(\d{1,2}):(\d{2})");
        return m.Success ? $"{int.Parse(m.Groups[1].Value):00}:{m.Groups[2].Value}" : null;
    }

    private static int Offset(string? dep, string? arr, string? given)
    {
        if (int.TryParse(given, out var g)) return g;
        return dep != null && arr != null && string.CompareOrdinal(arr, dep) < 0 ? 1 : 0;
    }

    /// <summary>"3h 50m", "2h", "230", "PT3H50M" → minutes.</summary>
    private static int? Minutes(string? d)
    {
        if (string.IsNullOrWhiteSpace(d)) return null;
        if (int.TryParse(d, out var n)) return n;
        var h = Regex.Match(d, @"(\d+)\s*h", RegexOptions.IgnoreCase);
        var m = Regex.Match(d, @"(\d+)\s*m", RegexOptions.IgnoreCase);
        if (!h.Success && !m.Success) return null;
        return (h.Success ? int.Parse(h.Groups[1].Value) * 60 : 0) + (m.Success ? int.Parse(m.Groups[1].Value) : 0);
    }
}
