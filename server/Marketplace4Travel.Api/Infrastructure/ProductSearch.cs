using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Domain;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Units = how many are on sale now (rooms, seats, pax…), summed over the listings.</summary>
public record SearchPlaceDto(string Value, string Label, int Listings, List<DateTime>? Dates, int Units = 0, string Unit = "");
public record SearchRouteDto(string From, string To, List<DateTime>? Dates, int Units = 0, string Unit = "");
public record SearchOptionsDto(InventoryCategory Category, string Mode, List<SearchPlaceDto> Places, List<SearchRouteDto> Routes);
public record ProductSearchRequest(InventoryCategory Category, string? Place, string? From, string? To, DateTime Date, int? Nights, int Quantity, string? Theme = null);
public record ProductFactDto(string Label, string Value);
/// <summary>Left = available for the searched date; Capacity = the seller's total for that date; Low = at or under the low-stock level.</summary>
public record ProductOfferDto(int InventoryId, string? SellerName, decimal? Price, decimal? Total, string Currency, string How, bool Instant, string Label,
    int? Left, decimal? CreditAvailable, bool RateCard, string PriceNote, int? Capacity = null, bool Low = false, string Unit = "",
    /// <summary>Agents only (seller shown): the seller's SLA, rating and badges.</summary>
    int? SellerId = null, TrustBadgesDto? Trust = null,
    /// <summary>Visas: this agency's own terms, to compare agencies side by side.</summary>
    VisaOfferDto? Visa = null)
{
    /// <summary>The buyer's price type with this seller: Own, MyAgent, Handshake (null = open price). Shown as a symbol on the results.</summary>
    public string? Tier { get; init; }
}
public record VisaOfferDto(int ProcessingDays, bool Express, int? ExpressDays, bool EVisa, int MandatoryDocs, List<string> Documents, string Entry, int? StayDays, int? ValidityDays, string? RejectionPolicy);
public record ProductResultDto(string Key, InventoryCategory Category, string Title, string? Subtitle, string? Place, DateTime? Start, DateTime? End,
    List<ProductFactDto> Facts, Dictionary<string, string> Facets, string? Image, List<ProductOfferDto> Offers, int TotalLeft = 0, string Unit = "",
    /// <summary>Sightseeing / activities: what the attractive card shows.</summary>
    TourCardDto? Tour = null,
    /// <summary>Visas: what the country page shows (type filter, documents per type, important info).</summary>
    VisaCardDto? Visa = null);
public record VisaCardDto(string Country, string VisaType, string Entry, int? StayDays, int? ValidityDays, int ProcessingDays, bool EVisa, bool Express, int? ExpressDays,
    List<VisaDoc> Documents, List<string> Notes, List<string> Eligibility, string? RejectionPolicy, List<VisaFaq> Faqs);
public record TourCardDto(string? Category, string? Duration, List<string> Badges, List<string> Languages, List<string> Times, List<string> Highlights, int Stops, List<string> Images);
/// <summary>Transfers: a pickup point and the drops it serves. Kind = Airport transfer / Train station / Bus station, or Zone (going to the airport).</summary>
public record TransferPlaceDto(string From, string Kind, List<string> To);
public record TransferOptionsDto(List<TransferPlaceDto> Pickups);
/// <summary>Pickup / return times are local at the pickup.</summary>
public record TransferSearchRequest(string From, string To, DateTime PickupAt, int Adults, int Children, int Bags, bool Return, DateTime? ReturnAt, int Infants = 0);
/// <summary>One vehicle for the route. Price = per vehicle (shared: the whole party); Total = for all vehicles needed.</summary>
public record TransferOfferDto(int InventoryId, string OptionId, string Title, string? VehicleType, string? VehicleClass, string? Model, string? Image, int? Seats, int? Bags,
    bool Shared, int? Minutes, int? FreeWaitMinutes, bool MeetGreet, int Vehicles, decimal? Price, decimal? Total, string Currency, string How, bool Instant, string Label,
    string? SellerName, int? SellerId, TrustBadgesDto? Trust, int? FreeCancelHours, string From, string To, bool Reverse, bool NightSurcharge, List<string> Extras, string? VehicleId = null) { public decimal? CreditAvailable { get; init; } }
public record TransferSearchResultDto(List<TransferOfferDto> Offers, bool PricesHidden, bool CanBook, string? Message, DistanceDto? Distance = null, bool CanRequest = false, int More = 0, bool Teaser = false,
    List<ApproxFareDto>? Approx = null)
{
    /// <summary>Transfer limits (2 Dec 2026): different country / too far; Level ok / warn / block with the reasons.</summary>
    public TransferLimitCheck? Limit { get; init; }
}
public record BusSearchRequest(string From, string To, DateTime Date, int Seats = 1);
public record BusSeatTypeDto(string Type, int Seats, decimal Price);
/// <summary>A bus on the route: FromPrice = cheapest seat at the viewer's level; SeatsLeft for the date; HasSeatMap = buyers pick exact seats.</summary>
public record BusOfferDto(int InventoryId, string Title, string? Operator, string BusType, bool Ac, bool Sleeper, bool Seater, string? DepartureTime, string? ArrivalTime,
    string? Duration, List<BusStop> Boarding, List<BusStop> Dropping, List<string> Amenities, List<BusCancelSlab> Cancellation, int SeatsLeft, int? TotalSeats,
    decimal? FromPrice, List<BusSeatTypeDto> SeatTypes, string Currency, string How, bool Instant, string Label, string? SellerName, int? SellerId, TrustBadgesDto? Trust,
    bool HasSeatMap, string? Image) { public decimal? CreditAvailable { get; init; } }
public record BusSearchResultDto(List<BusOfferDto> Buses, bool PricesHidden, bool CanBook, string? Message, int More = 0, bool Teaser = false);
/// <summary>Cruise search: all filters optional. Month = "yyyy-MM". Guests per cabin (cabins that take fewer are left out).</summary>
public record CruiseSearchRequest(string? Destination = null, string? Port = null, string? Month = null, int? NightsMin = null, int? NightsMax = null, string? Line = null, int Guests = 2);
/// <summary>Cheapest fare per person (2 sharing, at the viewer's level) for a cabin type on a sailing.</summary>
public record CruiseKindPriceDto(string Kind, decimal? PerPerson, int CabinsLeft);
public record CruiseDateDto(string SailingId, DateTime Date, decimal? From, int CabinsLeft, List<CruiseKindPriceDto> Kinds);
/// <summary>A cruise and its sail dates that match. Charges = port charges + gratuities per guest (at cost, on top of the fares).</summary>
public record CruiseOfferDto(int InventoryId, string Title, string? Line, string Ship, int Nights, string? Region, string? EmbarkPort, List<string> Ports, int SeaDays,
    string? Image, List<string> Highlights, List<CruiseDateDto> Dates, decimal? From, decimal Charges, string Currency, string How, bool Instant, string Label,
    string? SellerName, int? SellerId, TrustBadgesDto? Trust, bool Rich) { public decimal? CreditAvailable { get; init; } }
public record CruiseSearchResultDto(List<CruiseOfferDto> Cruises, bool PricesHidden, bool CanBook, string? Message, int More = 0, bool Teaser = false);
public record EventShowOfferDto(string ShowId, DateTime Start, string? GatesOpen, int Left, decimal? From);
/// <summary>An event with its upcoming shows: tickets left and the cheapest ticket at the viewer's level.</summary>
public record EventOfferDto(int InventoryId, string Title, string? EventType, string? Organiser, string Venue, string? City, string VenueKind, string? Image,
    List<string> Highlights, List<string> LineUp, List<EventShowOfferDto> Shows, decimal? From, int Left, bool EarlyBird, string Currency, string How, bool Instant,
    string Label, string? SellerName, int? SellerId, TrustBadgesDto? Trust,
    string? Sport = null, string? Tournament = null, string? HomeTeam = null, string? AwayTeam = null, string? Country = null) { public decimal? CreditAvailable { get; init; } }
public record EventSearchResultDto(List<EventOfferDto> Events, bool PricesHidden, bool CanBook, string? Message, int More = 0, bool Teaser = false);
/// <summary>Teaser = a public visitor's short list (More = how many more an agent would see).</summary>
public record ProductSearchResultDto(InventoryCategory Category, List<ProductResultDto> Results, bool PricesHidden, bool CanBook, int Nights, int Quantity, string? Message, int More = 0, bool Teaser = false);

/// <summary>
/// Search for every product except flights (which have their own engine): hotels, holidays, bus, car, visa, activities,
/// sightseeing, helicopter and cruise. Same rules as flight search: only what the viewer may book, at their own price,
/// the same product from several sellers grouped to compare, and the pickers offer only places / routes / dates on sale.
/// </summary>
public class ProductSearch(CatalogService flights, MarketService market, IServiceProvider services)
{
    private static readonly HashSet<InventoryCategory> RouteBased = [InventoryCategory.Bus, InventoryCategory.Helicopter];

    // What to show on a result card, and what to filter by, per product.
    private static readonly Dictionary<InventoryCategory, (string Key, string Label)[]> Facts = new()
    {
        [InventoryCategory.Hotel] = [("starRating", "Stars"), ("roomType", "Room"), ("mealPlan", "Meals"), ("location", "Area")],
        [InventoryCategory.Holidays] = [("duration", "Duration"), ("hotelCategory", "Hotels"), ("themes", "Themes"), ("minPax", "Min. pax")],
        [InventoryCategory.Bus] = [("busType", "Bus"), ("departureTime", "Departs"), ("arrivalTime", "Arrives"), ("boardingPoint", "Boarding")],
        [InventoryCategory.Car] = [("vehicleType", "Vehicle"), ("vehicleClass", "Class"), ("seats", "Seats"), ("bags", "Bags"), ("driverIncluded", "Driver")],
        [InventoryCategory.Visa] = [("visaType", "Type"), ("entry", "Entry"), ("stayDuration", "Stay"), ("processingTime", "Processing")],
        [InventoryCategory.Activity] = [("duration", "Duration"), ("timings", "Timings"), ("ageLimit", "Age"), ("difficulty", "Level")],
        [InventoryCategory.Sightseeing] = [("duration", "Duration"), ("tourType", "Tour"), ("guideLanguage", "Guide"), ("pickupPoint", "Pickup")],
        [InventoryCategory.Helicopter] = [("operator", "Operator"), ("tripType", "Trip"), ("flightDuration", "Flight"), ("weightLimit", "Weight")],
        [InventoryCategory.Event] = [("eventType", "Type"), ("venue", "Venue"), ("language", "Language"), ("duration", "Duration")],
        [InventoryCategory.Insurance] = [("insurer", "Insurer"), ("planType", "Plan"), ("region", "Region"), ("sumInsured", "Sum insured")],
        [InventoryCategory.Rail] = [("operator", "Pass"), ("passType", "Type"), ("countries", "Countries"), ("travelClass", "Class")],
        [InventoryCategory.Charter] = [("charterType", "Type"), ("model", "Model"), ("capacity", "Guests"), ("operator", "Operator")],
        [InventoryCategory.AirportService] = [("serviceType", "For"), ("serviceLevel", "Service"), ("terminal", "Terminal"), ("meetingPoint", "Meeting point")],
        [InventoryCategory.Mice] = [("miceType", "Type"), ("venue", "Venue"), ("hallCapacity", "Hall"), ("duration", "Duration")],
        [InventoryCategory.Cruise] = [("shipName", "Ship"), ("cabinType", "Cabin"), ("nights", "Nights"), ("ports", "Ports")],
    };
    private static readonly Dictionary<InventoryCategory, string[]> FacetKeys = new()
    {
        [InventoryCategory.Hotel] = ["starRating", "mealPlan"], [InventoryCategory.Holidays] = ["hotelCategory"], [InventoryCategory.Bus] = ["busType"],
        [InventoryCategory.Car] = ["vehicleType", "vehicleClass"], [InventoryCategory.Visa] = ["visaType", "entry"], [InventoryCategory.Activity] = ["difficulty"],
        [InventoryCategory.Sightseeing] = ["tourType"], [InventoryCategory.Helicopter] = ["tripType"], [InventoryCategory.Cruise] = ["cabinType"],
        [InventoryCategory.Charter] = ["charterType"], [InventoryCategory.Mice] = ["miceType"],
        [InventoryCategory.AirportService] = ["serviceType", "serviceLevel"],
    };

    private static string Norm(string? s) => Regex.Replace((CatalogService.Place(s) ?? s ?? "").Trim().ToLowerInvariant(), @"\s+", " ");
    private static string Show(string? s) => CatalogService.Place(s) ?? s?.Trim() ?? "";

    /// <summary>The "where" of a listing for place-based products (city, destination, country, departure port).</summary>
    private static IEnumerable<string> PlacesOf(Inventory i) => i.Category switch
    {
        InventoryCategory.Visa => new[] { CatalogService.Attr(i, "country"), i.Origin }.Where(x => !string.IsNullOrWhiteSpace(x))!,
        InventoryCategory.Holidays => new[] { i.Destination, i.Origin }.Where(x => !string.IsNullOrWhiteSpace(x))!,
        // Insurance plans name where they cover (Destination: "Schengen", "Worldwide excl. USA / Canada"), usually with no "from" place.
        InventoryCategory.Insurance => new[] { i.Destination, i.Origin }.Where(x => !string.IsNullOrWhiteSpace(x))!,
        _ => new[] { i.Origin }.Where(x => !string.IsNullOrWhiteSpace(x))!,
    };

    private static bool SingleDate(CatalogService.Candidate c) => !c.Calendar && c.Start != null && (c.End == null || c.End.Value.Date == c.Start.Value.Date);

    /// <summary>Future dates with stock (calendar dates, or the one date of a fixed departure). Null = any date in the listing's range.</summary>
    private static List<DateTime>? DatesOf(CatalogService.Candidate c, DateTime today)
    {
        if (c.Calendar) return c.Stock.Rates.Where(r => !r.IsClosed && r.Date >= today && r.AvailableQuantity > 0).Select(r => r.Date.Date).ToList();
        if (SingleDate(c)) return c.Start!.Value.Date >= today && c.Stock.AvailableQuantity > 0 ? [c.Start.Value.Date] : [];
        return (c.End == null || c.End.Value.Date >= today) && c.Stock.AvailableQuantity > 0 ? null : [];
    }

    public async Task<SearchOptionsDto> OptionsAsync(CatalogViewer viewer, InventoryCategory category)
    {
        if (category == InventoryCategory.Airline) throw new AppException("Use the flight search for flights.");
        var today = DateTime.UtcNow.Date;
        var pool = (await flights.CandidatesAsync(viewer, category)).Select(c => (c, d: DatesOf(c, today))).Where(x => x.d == null || x.d.Count > 0).ToList();
        static List<DateTime>? Merge(IEnumerable<List<DateTime>?> all) { var l = all.ToList(); return l.Any(x => x == null) ? null : l.SelectMany(x => x!).Distinct().OrderBy(x => x).Take(60).ToList(); }
        if (RouteBased.Contains(category))
        {
            var routes = pool.Where(x => !string.IsNullOrWhiteSpace(x.c.Inv.Origin) && !string.IsNullOrWhiteSpace(x.c.Inv.Destination))
                .GroupBy(x => (Norm(x.c.Inv.Origin), Norm(x.c.Inv.Destination)))
                .Select(g => new SearchRouteDto(Show(g.First().c.Inv.Origin), Show(g.First().c.Inv.Destination), Merge(g.Select(x => x.d)), g.Sum(x => UnitsOf(x.c, today)), g.First().c.Inv.Unit))
                .OrderBy(r => r.From).ThenBy(r => r.To).ToList();
            return new SearchOptionsDto(category, "route", [], routes);
        }
        var places = pool.SelectMany(x => PlacesOf(x.c.Inv).Select(p => (p, x.c, x.d))).GroupBy(x => Norm(x.p))
            .Select(g => new SearchPlaceDto(Show(g.First().p), Show(g.First().p), g.Select(x => x.c.Inv.Id).Distinct().Count(), Merge(g.Select(x => x.d)),
                g.DistinctBy(x => x.c.Inv.Id).Sum(x => UnitsOf(x.c, today)), g.First().c.Inv.Unit))
            .OrderBy(p => p.Label).ToList();
        return new SearchOptionsDto(category, "place", places, []);
    }

    /// <summary>Units on sale now: today's stock, or for date-wise listings the next date that has stock.</summary>
    private static int UnitsOf(CatalogService.Candidate c, DateTime today) => c.Calendar
        ? c.Stock.Rates.Where(r => !r.IsClosed && r.Date >= today && r.AvailableQuantity > 0).OrderBy(r => r.Date).Select(r => r.AvailableQuantity).FirstOrDefault()
        : Math.Max(0, c.Stock.AvailableQuantity);

    public async Task<ProductSearchResultDto> SearchAsync(CatalogViewer viewer, ProductSearchRequest r)
    {
        if (r.Category == InventoryCategory.Airline) throw new AppException("Use the flight search for flights.");
        var opts = await flights.OptionsAsync();
        if (!opts.Enabled) throw new AppException("Search is switched off.", 404);
        var today = DateTime.UtcNow.Date;
        var date = r.Date.Date;
        if (date < today) throw new AppException("The date can't be in the past.");
        var qty = Math.Clamp(r.Quantity, 1, 50);
        var perNight = r.Category is InventoryCategory.Hotel;
        var nights = perNight ? Math.Clamp(r.Nights ?? 1, 1, 30) : (r.Category == InventoryCategory.Car ? Math.Clamp(r.Nights ?? 1, 1, 30) : 1);
        var route = RouteBased.Contains(r.Category);
        if (route && (string.IsNullOrWhiteSpace(r.From) || string.IsNullOrWhiteSpace(r.To))) throw new AppException("Choose where from and where to.");
        var theme = string.IsNullOrWhiteSpace(r.Theme) ? null : r.Theme.Trim();
        // A theme alone (Travel by theme tiles) searches every place.
        if (!route && string.IsNullOrWhiteSpace(r.Place) && theme == null) throw new AppException(r.Category == InventoryCategory.Visa ? "Choose a country." : "Choose a place.");
        var hidden = viewer is CatalogViewer.Portal { PricesHidden: true } or CatalogViewer.Public { PricesHidden: true };
        var canBook = viewer is CatalogViewer.Agent || viewer is CatalogViewer.Portal { PricesHidden: false };

        var results = new List<(string Key, Inventory Inv, ProductOfferDto Offer)>();
        foreach (var c in await flights.CandidatesAsync(viewer, r.Category))
        {
            var i = c.Inv;
            if (route ? Norm(i.Origin) != Norm(r.From) || Norm(i.Destination) != Norm(r.To) : !string.IsNullOrWhiteSpace(r.Place) && !PlacesOf(i).Any(p => Norm(p) == Norm(r.Place))) continue;
            if (theme != null && !ThemeService.Has(i, theme)) continue;
            // Dates: calendar dates are checked by the price; fixed departures must match; ranges must cover the whole stay.
            if (!c.Calendar)
            {
                if (SingleDate(c) ? c.Start!.Value.Date != date : (c.Start?.Date > date || (c.End != null && date.AddDays(perNight ? nights - 1 : 0) > c.End.Value.Date))) continue;
            }
            var card = RateCards.Parse(c.Stock.RateCardJson) != null;
            var unit = await c.Price(date, qty, i.IsPerNight && !card ? nights : null, null);
            if (unit == null && card) unit = await PriceFromRateCard(c, date, qty);
            if (unit == null) continue;
            var rate = c.Calendar ? c.Stock.Rates.FirstOrDefault(x => x.Date == date) : null;
            var left = c.Calendar ? rate?.AvailableQuantity : c.Stock.AvailableQuantity;
            var capacity = c.Calendar ? rate?.TotalQuantity : c.Stock.TotalQuantity;
            var low = left != null && capacity != null && StockRules.IsLow(left.Value, capacity.Value, c.Stock.LowStockAlert);
            var unitName = i.Unit;
            var note = card ? $"from, per {unitName}" : perNight ? $"per {unitName}, {nights} night{(nights > 1 ? "s" : "")}" : i.IsPerNight ? $"per {unitName}, {nights} day{(nights > 1 ? "s" : "")}" : $"per {unitName}";
            var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : c.How == "Offline" || i.BookingMode == BookingMode.Offline ? "Seller confirms" : i.BookingMode == BookingMode.RequestOnly ? "Request only" : "Request";
            results.Add((KeyOf(i), i, new ProductOfferDto(i.Id, c.SellerName, hidden ? null : unit, hidden ? null : unit * qty, i.Currency, c.How, c.Instant, label,
                left, c.Credit, card, note, capacity, low, unitName, c.SellerName != null ? c.SellerId : null, null,
                i.Category == InventoryCategory.Visa && Visas.Parse(i.VisaJson) is { } vo
                    ? new VisaOfferDto(vo.ProcessingDays, vo.Express, vo.ExpressDays, vo.EVisa, vo.Documents.Count(d => d.Mandatory), vo.Documents.Select(d => d.Name + (d.Mandatory ? "" : " (optional)")).ToList(), vo.Entry, vo.StayDays, vo.ValidityDays, vo.RejectionPolicy)
                    : null) with { Tier = c.Tier?.ToString() }));
        }
        var grouped = results.GroupBy(x => x.Key).Select(g =>
        {
            var offers = g.Select(x => x.Offer).OrderBy(o => o.Price ?? decimal.MaxValue).ThenByDescending(o => o.Instant).ToList();
            var inv = g.First(x => x.Offer.InventoryId == offers[0].InventoryId).Inv;
            var facts = Facts.GetValueOrDefault(inv.Category, []).Select(f => (f.Label, V: CatalogService.Attr(inv, f.Key))).Where(f => f.V != null)
                .Select(f => new ProductFactDto(f.Label, f.Label == "Stars" ? $"{f.V}★" : f.V!)).ToList();
            var facets = FacetKeys.GetValueOrDefault(inv.Category, []).Select(k => (k, v: CatalogService.Attr(inv, k))).Where(x => x.v != null).ToDictionary(x => x.k, x => x.v!);
            var images = Json.ParseList(inv.ImagesJson);
            var title = inv.Category == InventoryCategory.Hotel ? CatalogService.Attr(inv, "hotelName") ?? inv.Title : inv.Title;
            var subtitle = route ? $"{Show(inv.Origin)} → {Show(inv.Destination)}" : string.Join(" · ", PlacesOf(inv).Select(Show).Distinct());
            TourCardDto? tour = null;
            if (inv.Category is InventoryCategory.Sightseeing or InventoryCategory.Activity && Packages.Parse(inv.PackageJson) is { } pk)
            {
                var badges = new List<string>();
                if (pk.FreeCancelHours is > 0) badges.Add("Free cancellation");
                if (offers[0].Instant) badges.Add("Instant confirmation");
                if (pk.SkipLine) badges.Add("Skip the line");
                if (pk.Pickup) badges.Add("Hotel pickup");
                if (pk.MobileTicket) badges.Add("Mobile ticket");
                if (pk.Guide) badges.Add("Guided");
                tour = new TourCardDto(pk.TourCategory, pk.DurationText, badges, pk.Languages ?? [], (pk.Slots ?? []).Select(x => x.Time).ToList(), (pk.Highlights ?? []).Take(3).ToList(),
                    pk.Stops?.Count ?? 0, images.Concat((pk.Stops ?? []).Select(x => x.Image).Where(x => x != null).Select(x => x!)).Distinct().Take(4).ToList());
            }
            var vi = inv.Category == InventoryCategory.Visa ? Visas.Parse(inv.VisaJson) : null;
            var visa = vi == null ? null : new VisaCardDto(vi.Country, vi.VisaType, vi.Entry, vi.StayDays, vi.ValidityDays, vi.ProcessingDays, vi.EVisa, vi.Express, vi.ExpressDays,
                vi.Documents, vi.Notes ?? [], vi.Eligibility ?? [], vi.RejectionPolicy, vi.Faqs ?? []);
            return new ProductResultDto(g.Key, inv.Category, title, subtitle, Show(PlacesOf(inv).FirstOrDefault()), inv.StartDate, inv.EndDate, facts, facets,
                images.FirstOrDefault(), offers, offers.Sum(o => o.Left ?? 0), inv.Unit, tour, visa);
        }).OrderBy(x => x.Offers[0].Price ?? decimal.MaxValue).ToList();
        return new ProductSearchResultDto(r.Category, grouped, hidden, canBook, nights, qty,
            grouped.Count == 0 ? "Nothing available for this search. Try another date or place." : null);
    }

    /// <summary>Rate-card cars: the price shown is the cheapest service, per vehicle.</summary>
    private static async Task<decimal?> PriceFromRateCard(CatalogService.Candidate c, DateTime date, int qty)
    {
        var card = RateCards.Parse(c.Stock.RateCardJson)!;
        if (card.Options.Count > 0) return await c.Price(date, qty, null, new RateSelection(card.Options.OrderBy(o => o.Price).First().Id));
        // A car priced only by km (no fixed services): the "from" price is its minimum fare, a short trip inside its own city.
        // (Before, the empty service list crashed the whole search, so every car in that city disappeared.)
        if (card.Km == null && card.Vehicles?.Any(v => v.Km != null) != true) return null;
        var place = c.Inv.Origin ?? "";
        var trip = new TransferTrip(false, date.AddHours(10), null, 1, 0, 0, null, null, null, null, 0, false, place, place, 0);
        try { return await c.Price(date, qty, null, new RateSelection(RateCards.KmOption, false, null, trip)); }
        catch (AppException) { return null; }
    }

    /// <summary>The same product from different sellers gets the same key, so buyers can compare them.</summary>
    private static string KeyOf(Inventory i)
    {
        string A(string k) => Norm(CatalogService.Attr(i, k));
        var title = Norm(Regex.Replace(i.Title, @"^test\s*-\s*", "", RegexOptions.IgnoreCase));
        return i.Category switch
        {
            InventoryCategory.Hotel => $"h|{A("hotelName")}|{A("roomType")}|{A("mealPlan")}|{Norm(i.Origin)}",
            InventoryCategory.Bus => $"b|{A("operator")}|{Norm(i.Origin)}|{Norm(i.Destination)}|{A("departureTime")}|{i.StartDate:yyyyMMdd}",
            InventoryCategory.Cruise => $"c|{A("cruiseLine")}|{A("shipName")}|{A("cabinType")}|{i.StartDate:yyyyMMdd}",
            InventoryCategory.Helicopter => $"x|{A("operator")}|{Norm(i.Origin)}|{Norm(i.Destination)}|{A("tripType")}",
            InventoryCategory.Car => $"r|{A("model")}|{A("vehicleType")}|{Norm(i.Origin)}",
            InventoryCategory.Visa => $"v|{A("country")}|{A("visaType")}|{A("entry")}|{A("stayDuration")}",
            _ => $"{(int)i.Category}|{title}|{Norm(i.Origin)}",
        };
    }

    // ---------------- Transfers (car rate cards) ----------------

    /// <summary>Pickup points on sale (airports, stations and the zones served), both ways: airport → zone and zone → airport.</summary>
    public async Task<TransferOptionsDto> TransferOptionsAsync(CatalogViewer viewer)
    {
        var today = DateTime.UtcNow.Date;
        var pairs = new List<(string From, string To, string Kind, bool Reverse)>();
        foreach (var c in await flights.CandidatesAsync(viewer, InventoryCategory.Car))
        {
            if (c.Stock.AvailableQuantity <= 0 || (c.End != null && c.End.Value.Date < today)) continue;
            if (RateCards.Parse(c.Stock.RateCardJson) is not { } card) continue;
            foreach (var o in card.Options.Where(o => RateCards.IsTransfer(o.Group) && o.Place != null))
            {
                pairs.Add((o.Place!, o.Title, o.Group, false));
                pairs.Add((o.Title, o.Place!, o.Group, true));
            }
        }
        var pickups = pairs.GroupBy(p => Norm(p.From))
            .Select(g => new TransferPlaceDto(g.First().From, g.First().Reverse ? "Zone" : g.First().Kind,
                g.GroupBy(x => Norm(x.To)).Select(x => x.First().To).OrderBy(x => x).ToList()))
            .OrderBy(p => p.Kind == "Zone").ThenBy(p => p.From).ToList();
        return new TransferOptionsDto(pickups);
    }

    /// <summary>
    /// Every vehicle that serves the route on the date, with the price for the whole journey (return, night surcharge, shared per person,
    /// several vehicles when the party does not fit one) at the viewer's own price.
    /// </summary>
    public async Task<TransferSearchResultDto> TransfersAsync(CatalogViewer viewer, TransferSearchRequest r)
    {
        var opts = await flights.OptionsAsync();
        if (!opts.Enabled) throw new AppException("Search is switched off.", 404);
        if (string.IsNullOrWhiteSpace(r.From) || string.IsNullOrWhiteSpace(r.To)) throw new AppException("Choose the pickup and the drop.");
        if (r.Adults < 1 || r.Adults > 60 || r.Children is < 0 or > 60 || r.Infants is < 0 or > 20 || r.Bags is < 0 or > 100) throw new AppException("Check the number of passengers and bags.");
        if (r.PickupAt.Date < AgencyTime.EarliestToday) throw new AppException("The pickup date can't be in the past.");
        if (r.Return && (r.ReturnAt == null || r.ReturnAt <= r.PickupAt)) throw new AppException("Enter a return date and time after the pickup.");
        var hidden = viewer is CatalogViewer.Portal { PricesHidden: true } or CatalogViewer.Public { PricesHidden: true };
        var canBook = viewer is CatalogViewer.Agent || viewer is CatalogViewer.Portal { PricesHidden: false };
        var date = r.PickupAt.Date;
        var pax = r.Adults + r.Children;
        var offers = new List<TransferOfferDto>();
        var tset = await services.GetRequiredService<TransferRequestService>().SettingsAsync();
        var dist = await services.GetRequiredService<TransferDistance>().KmAsync(r.From, r.To);
        // Transfer limits (2 Dec 2026): a blocked trip shows only the reason; a warning goes with the results.
        var limitSvc = services.GetRequiredService<TransferLimitService>();
        var lset = await limitSvc.SettingsAsync();
        var limit = await limitSvc.CheckAsync(r.From, r.To, dist?.Km, null, lset);
        if (limit.Blocked) return new TransferSearchResultDto([], hidden, canBook, limit.Reasons.First(), dist) { Limit = limit };
        var fromCity = dist?.FromCity ?? Places.Find(r.From)?.City;
        var toCity = dist?.ToCity ?? Places.Find(r.To)?.City;
        foreach (var c in await flights.CandidatesAsync(viewer, InventoryCategory.Car))
        {
            if (RateCards.Parse(c.Stock.RateCardJson) is not { } card || c.Stock.UseRateCalendar) continue;
            if (c.Start?.Date > date || (c.End != null && c.End.Value.Date < (r.ReturnAt?.Date ?? date))) continue;
            var i = c.Inv;
            int? baseSeats = int.TryParse(CatalogService.Attr(c.Stock, "seats"), out var s0) && s0 > 0 ? s0 : null;
            int? baseBags = int.TryParse(CatalogService.Attr(c.Stock, "bags"), out var b0) && b0 > 0 ? b0 : null;
            var baseCard = card;
            // The listing's own vehicle, then each other vehicle on the card (own seats, bags and prices).
            foreach (var vid in new string?[] { null }.Concat(baseCard.Vehicles?.Select(v => (string?)v.Id) ?? []))
            {
            var (vc, seats, bags, vname) = RateCards.ForVehicle(baseCard, vid, baseSeats, baseBags);
            card = vc;
            foreach (var o in card.Options.Where(o => RateCards.IsTransfer(o.Group) && o.Place != null))
            {
                bool reverse;
                if (Norm(o.Place) == Norm(r.From) && Norm(o.Title) == Norm(r.To)) reverse = false;
                else if (Norm(o.Title) == Norm(r.From) && Norm(o.Place) == Norm(r.To)) reverse = true;
                else continue;
                var vehicles = o.Shared ? 1 : RateCards.VehiclesNeeded(pax + r.Infants, r.Bags, seats, bags);
                if (vehicles > 5 || vehicles > c.Stock.AvailableQuantity) continue;
                var trip = new TransferTrip(r.Return, r.PickupAt, null, r.Adults, r.Children, r.Bags, null, null, r.ReturnAt, null, r.Infants, reverse);
                var unit = await c.Price(date, vehicles, null, new RateSelection(o.Id, false, null, trip, VehicleId: vid));
                if (unit == null) continue;
                var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : i.BookingMode == BookingMode.Offline ? "Seller confirms" : i.BookingMode == BookingMode.RequestOnly ? "Request only" : "Request";
                var night = card.Transfer is { NightPercent: > 0 } tr && (InWindow(tr, r.PickupAt) || (r.Return && InWindow(tr, r.ReturnAt!.Value)));
                offers.Add(new TransferOfferDto(i.Id, o.Id, i.Title, vname ?? CatalogService.Attr(i, "vehicleType"), vname == null ? CatalogService.Attr(i, "vehicleClass") : null, vname ?? CatalogService.Attr(i, "model"),
                    Json.ParseList(i.ImagesJson).FirstOrDefault(), seats, bags, o.Shared, o.Minutes, o.FreeWaitMinutes, o.MeetGreet, vehicles,
                    hidden ? null : unit, hidden ? null : unit * vehicles, i.Currency, c.How, c.Instant, label, c.SellerName, c.SellerName != null ? c.SellerId : null, null,
                    card.Transfer?.FreeCancelHours, reverse ? o.Title : o.Place!, reverse ? o.Place! : o.Title, reverse, night,
                    card.Extras.Select(e => e.Label).Take(8).ToList(), vid) with { CreditAvailable = c.Credit });
            }
            // Price by km: vehicles serving the pickup or drop city, within their longest trip.
            if (tset.KmPricing && card.Km is { } km && dist != null && dist.Km <= km.MaxKm)
            {
                var served = new HashSet<string>((km.Cities is { Count: > 0 } list ? list : [i.Origin ?? ""]).SelectMany(x => new[] { x, Places.Find(x)?.City ?? x }), StringComparer.OrdinalIgnoreCase);
                if (!Places.CityKeys(fromCity ?? r.From).Overlaps(served) && !Places.CityKeys(toCity ?? r.To).Overlaps(served)) continue;
                var vehicles = RateCards.VehiclesNeeded(pax + r.Infants, r.Bags, seats, bags);
                if (vehicles > 5 || vehicles > c.Stock.AvailableQuantity) continue;
                var trip = new TransferTrip(r.Return, r.PickupAt, null, r.Adults, r.Children, r.Bags, null, null, r.ReturnAt, null, r.Infants, false, r.From, r.To, dist.Km);
                decimal? unit;
                try { unit = await c.Price(date, vehicles, null, new RateSelection(RateCards.KmOption, false, null, trip, VehicleId: vid)); } catch (AppException) { continue; }
                if (unit == null) continue;
                var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : i.BookingMode == BookingMode.Offline ? "Seller confirms" : i.BookingMode == BookingMode.RequestOnly ? "Request only" : "Request";
                var night = card.Transfer is { NightPercent: > 0 } tr2 && (InWindow(tr2, r.PickupAt) || (r.Return && InWindow(tr2, r.ReturnAt!.Value)));
                offers.Add(new TransferOfferDto(i.Id, RateCards.KmOption, i.Title, vname ?? CatalogService.Attr(i, "vehicleType"), vname == null ? CatalogService.Attr(i, "vehicleClass") : null, vname ?? CatalogService.Attr(i, "model"),
                    Json.ParseList(i.ImagesJson).FirstOrDefault(), seats, bags, false, dist.Minutes, km.FreeWaitMinutes, km.MeetGreet, vehicles,
                    hidden ? null : unit, hidden ? null : unit * vehicles, i.Currency, c.How, c.Instant, label, c.SellerName, c.SellerName != null ? c.SellerId : null, null,
                    card.Transfer?.FreeCancelHours, r.From, r.To, false, night, card.Extras.Select(e => e.Label).Take(8).ToList(), vid) with { CreditAvailable = c.Credit });
            }
            }
            card = baseCard;
        }
        // A vehicle type with its own block distance (e.g. bus 600 km) drops out of a longer trip.
        if (lset.Enabled && dist?.Km is { } tripKm)
            offers = offers.Where(o => TransferLimitService.KmLimits(lset, limit.FromCountry, o.VehicleType) is var (_, blk) && (blk <= 0 || tripKm <= blk)).ToList();
        var sorted = offers.OrderBy(o => o.Total ?? decimal.MaxValue).ThenByDescending(o => o.Instant).ToList();
        var canRequest = tset.Requests && (viewer is CatalogViewer.Agent || (viewer is CatalogViewer.Public && tset.PublicRequests));
        return new TransferSearchResultDto(sorted, hidden, canBook, sorted.Count == 0
            ? (tset.Requests ? "No supplier has a price for this route yet. Send a transfer request: suppliers in the city answer with their price." : "No vehicle serves this route on that date for your group. Try another time, or fewer passengers or bags.")
            : null, dist, canRequest)
        { Approx = hidden || viewer is CatalogViewer.Portal || !tset.ShowApprox ? null : TransferRequestService.Approx(tset, dist?.Km, r.Return, pax), Limit = limit };
    }

    private static bool InWindow(TransferRules r, DateTime at)
    {
        if (!TimeSpan.TryParse(r.NightFrom, out var from) || !TimeSpan.TryParse(r.NightTo, out var to)) return false;
        var t = at.TimeOfDay;
        return from > to ? t >= from || t < to : t >= from && t < to;
    }

    // ---------------- Buses (rich search) ----------------

    /// <summary>
    /// Every bus on the route and date the viewer may book: operator, type, times, boarding / dropping points, amenities, seats left on that date
    /// (from the seat map), the cheapest seat and each seat type's price at the viewer's level.
    /// </summary>
    public async Task<BusSearchResultDto> BusesAsync(CatalogViewer viewer, BusSearchRequest r)
    {
        var opts = await flights.OptionsAsync();
        if (!opts.Enabled) throw new AppException("Search is switched off.", 404);
        if (string.IsNullOrWhiteSpace(r.From) || string.IsNullOrWhiteSpace(r.To)) throw new AppException("Choose where from and where to.");
        var date = r.Date.Date;
        if (date < AgencyTime.EarliestToday) throw new AppException("The date can't be in the past.");
        var seats = Math.Clamp(r.Seats, 1, 10);
        var hidden = viewer is CatalogViewer.Portal { PricesHidden: true } or CatalogViewer.Public { PricesHidden: true };
        var canBook = viewer is CatalogViewer.Agent || viewer is CatalogViewer.Portal { PricesHidden: false };
        var list = new List<BusOfferDto>();
        foreach (var c in await flights.CandidatesAsync(viewer, InventoryCategory.Bus))
        {
            var i = c.Inv;
            if (Norm(i.Origin) != Norm(r.From) || Norm(i.Destination) != Norm(r.To)) continue;
            if (!c.Calendar && (SingleDate(c) ? c.Start!.Value.Date != date : (c.Start?.Date > date || (c.End != null && date > c.End.Value.Date)))) continue;
            var from = await c.Price(date, seats, null, null);
            if (from == null) continue;
            var bus = Buses.Parse(c.Stock.BusJson);
            var rate = c.Calendar ? c.Stock.Rates.FirstOrDefault(x => x.Date == date) : null;
            var left = c.Calendar ? rate?.AvailableQuantity ?? 0 : c.Stock.AvailableQuantity;
            var taken = bus != null ? await market.TakenSeatsAsync(c.Stock.Id, date) : null;
            if (taken != null) left = Math.Min(left, taken.Free);
            if (left < seats) continue;
            // Seat-type prices for this viewer: quote one free seat of each type with the same price function as the booking.
            var types = new List<BusSeatTypeDto>();
            if (bus != null && !hidden)
                foreach (var g in bus.Seats.Where(s => !s.Blocked).GroupBy(Buses.SeatType))
                {
                    var free = g.FirstOrDefault(s => !taken!.Taken.Contains(s.Id));
                    var price = free == null ? null : await c.Price(date, 1, null, new RateSelection("bus", Bus: new BusPick([free.Id], null, null)));
                    types.Add(new BusSeatTypeDto(g.Key, g.Count(s => !taken!.Taken.Contains(s.Id)), price ?? 0));
                }
            var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : i.BookingMode == BookingMode.Offline ? "Seller confirms" : i.BookingMode == BookingMode.RequestOnly ? "Request only" : "Request";
            var busType = CatalogService.Attr(i, "busType") ?? "";
            list.Add(new BusOfferDto(i.Id, i.Title, CatalogService.Attr(i, "operator"), busType, !busType.Contains("Non-AC", StringComparison.OrdinalIgnoreCase) && Regex.IsMatch(busType, @"AC|Volvo|Scania|Multi-Axle|Mercedes", RegexOptions.IgnoreCase),
                busType.Contains("Sleeper", StringComparison.OrdinalIgnoreCase) || bus?.Seats.Any(s => s.Kind == "Sleeper") == true,
                busType.Contains("Seater", StringComparison.OrdinalIgnoreCase) || bus?.Seats.Any(s => s.Kind == "Seater") == true,
                CatalogService.Attr(i, "departureTime"), CatalogService.Attr(i, "arrivalTime"), bus?.Duration,
                bus?.Boarding ?? (CatalogService.Attr(i, "boardingPoint") is { } bp ? [new BusStop("b1", bp, CatalogService.Attr(i, "departureTime") ?? "", 0, null, null)] : []),
                bus?.Dropping ?? (CatalogService.Attr(i, "droppingPoint") is { } dp ? [new BusStop("d1", dp, CatalogService.Attr(i, "arrivalTime") ?? "", 0, null, null)] : []),
                bus?.Amenities ?? [], bus?.Cancellation ?? [], left, bus != null ? Buses.SellableSeats(bus) : (c.Calendar ? rate?.TotalQuantity : c.Stock.TotalQuantity),
                hidden ? null : from, types, i.Currency, c.How, c.Instant, label, c.SellerName, c.SellerName != null ? c.SellerId : null, null, bus != null,
                Json.ParseList(i.ImagesJson).FirstOrDefault()) with { CreditAvailable = c.Credit });
        }
        var sorted = list.OrderBy(o => o.DepartureTime ?? "99").ToList();
        return new BusSearchResultDto(sorted, hidden, canBook, sorted.Count == 0 ? "No buses on this route on that date. Try another date." : null);
    }

    // ---------------- Cruises (rich search) ----------------

    /// <summary>
    /// Every cruise the viewer may book with its sail dates that match: route (ports, sea days), cabins left per date and the cheapest
    /// per-person fare of each cabin type (2 sharing) at the viewer's level, priced by the same quote as the booking.
    /// </summary>
    public async Task<CruiseSearchResultDto> CruisesAsync(CatalogViewer viewer, CruiseSearchRequest r)
    {
        var opts = await flights.OptionsAsync();
        if (!opts.Enabled) throw new AppException("Search is switched off.", 404);
        var hidden = viewer is CatalogViewer.Portal { PricesHidden: true } or CatalogViewer.Public { PricesHidden: true };
        var canBook = viewer is CatalogViewer.Agent || viewer is CatalogViewer.Portal { PricesHidden: false };
        var guests = Math.Clamp(r.Guests, 1, 8);
        var today = DateTime.UtcNow.Date;
        DateTime? month = DateTime.TryParseExact(r.Month ?? "", "yyyy-MM", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var m) ? m : null;
        bool Has(string? hay, string? needle) => string.IsNullOrWhiteSpace(needle) || (hay ?? "").Contains(needle.Trim(), StringComparison.OrdinalIgnoreCase);
        var list = new List<CruiseOfferDto>();
        foreach (var c in await flights.CandidatesAsync(viewer, InventoryCategory.Cruise))
        {
            var i = c.Inv;
            var cruise = Cruises.Parse(c.Stock.CruiseJson);
            var line = cruise?.Line ?? CatalogService.Attr(i, "cruiseLine");
            var ship = cruise?.Ship ?? CatalogService.Attr(i, "shipName") ?? i.Title;
            var nights = cruise?.Nights ?? (int.TryParse(CatalogService.Attr(i, "nights"), out var n) ? n : 0);
            var ports = cruise != null ? cruise.Days.Where(d => !d.AtSea).Select(d => d.Port).ToList()
                : (CatalogService.Attr(i, "ports") ?? "").Split(new[] { ',', '-', '→' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Where(x => !x.Equals("At sea", StringComparison.OrdinalIgnoreCase)).ToList();
            var region = cruise?.Region ?? i.Destination;
            var embark = cruise?.EmbarkPort ?? i.Origin;
            if (!Has($"{region} {string.Join(" ", ports)} {i.Title} {i.Destination}", r.Destination)) continue;
            if (!Has(embark, r.Port)) continue;
            if (!Has(line, r.Line)) continue;
            if (r.NightsMin is { } lo && nights < lo) continue;
            if (r.NightsMax is { } hi && nights > hi) continue;
            var dates = new List<CruiseDateDto>();
            if (cruise != null)
            {
                var left = await market.CruiseLeftAsync(c.Stock.Id);
                foreach (var s in Cruises.Upcoming(cruise).Where(s => month == null || (s.Date.Year == month.Value.Year && s.Date.Month == month.Value.Month)).Take(12))
                {
                    var l = left.FirstOrDefault(x => x.SailingId == s.Id)?.Left ?? [];
                    var kinds = new List<CruiseKindPriceDto>();
                    foreach (var g in s.Fares.Select(f => (Fare: f, Cabin: cruise.Cabins.First(x => x.Id == f.CabinId)))
                                 .Where(x => x.Cabin.MaxGuests >= guests && l.GetValueOrDefault(x.Fare.CabinId) > 0).GroupBy(x => x.Cabin.Kind))
                    {
                        var best = g.OrderBy(x => x.Fare.PerPerson).First();
                        decimal? pp = null;
                        if (!hidden && await c.Price(s.Date, 1, null, new RateSelection("cruise", Cruise: new CruisePick(s.Id, [new CruiseRoom(best.Fare.CabinId, 2, 0)]))) is { } cabin)
                            pp = Math.Round(cabin / 2 - Cruises.ChargesPerGuest(cruise), 2);
                        kinds.Add(new CruiseKindPriceDto(g.Key, pp, g.Sum(x => l.GetValueOrDefault(x.Fare.CabinId))));
                    }
                    if (kinds.Count == 0) continue;
                    kinds = kinds.OrderBy(k => Array.IndexOf(Cruises.Kinds, k.Kind)).ToList();
                    dates.Add(new CruiseDateDto(s.Id, s.Date, kinds.Select(k => k.PerPerson).Min(), kinds.Sum(k => k.CabinsLeft), kinds));
                }
            }
            else if (c.Start is { } start && start.Date >= today && (month == null || (start.Year == month.Value.Year && start.Month == month.Value.Month)) && c.Stock.AvailableQuantity > 0)
            {
                // A simple cruise listing (no sail dates): one departure, priced per cabin.
                var price = hidden ? null : await c.Price(start.Date, 1, null, null);
                if (!hidden && price == null) continue;
                var kind = CatalogService.Attr(i, "cabinType") ?? "Cabin";
                dates.Add(new CruiseDateDto("", start.Date, price == null ? null : Math.Round(price.Value / 2, 2), c.Stock.AvailableQuantity, [new CruiseKindPriceDto(kind, price == null ? null : Math.Round(price.Value / 2, 2), c.Stock.AvailableQuantity)]));
            }
            if (dates.Count == 0) continue;
            var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : i.BookingMode == BookingMode.Offline ? "Seller confirms" : i.BookingMode == BookingMode.RequestOnly ? "Request only" : "Request";
            list.Add(new CruiseOfferDto(i.Id, i.Title, line, ship, nights, region, embark, ports, cruise?.Days.Count(d => d.AtSea) ?? 0,
                cruise?.ShipImage ?? Json.ParseList(i.ImagesJson).FirstOrDefault(), cruise?.Highlights ?? [], dates, hidden ? null : dates.Select(d => d.From).Min(),
                cruise != null ? Cruises.ChargesPerGuest(cruise) : 0, i.Currency, c.How, c.Instant, label, c.SellerName, c.SellerName != null ? c.SellerId : null, null, cruise != null) with { CreditAvailable = c.Credit });
        }
        var sorted = list.OrderBy(o => o.Dates.Min(d => d.Date)).ThenBy(o => o.From ?? decimal.MaxValue).ToList();
        return new CruiseSearchResultDto(sorted, hidden, canBook, sorted.Count == 0 ? "No cruises match. Try another month or fewer filters." : null);
    }

    // ---------------- Events ----------------
    /// <summary>The country of a city in the place list (null when unknown).</summary>
    private static string? CountryOf(string? city) => string.IsNullOrWhiteSpace(city) ? null
        : Places.Tree.FirstOrDefault(c => c.Cities.Contains(city.Trim(), StringComparer.OrdinalIgnoreCase) || c.States.Any(s => s.Cities.Contains(city.Trim(), StringComparer.OrdinalIgnoreCase)))?.Name;

    /// <summary>Every event the viewer may book with its upcoming shows, tickets left per show and the cheapest ticket at the viewer's level.</summary>
    public async Task<EventSearchResultDto> EventsAsync(CatalogViewer viewer)
    {
        var opts = await flights.OptionsAsync();
        if (!opts.Enabled) throw new AppException("Search is switched off.", 404);
        var hidden = viewer is CatalogViewer.Portal { PricesHidden: true } or CatalogViewer.Public { PricesHidden: true };
        var canBook = viewer is CatalogViewer.Agent || viewer is CatalogViewer.Portal { PricesHidden: false };
        var list = new List<EventOfferDto>();
        foreach (var c in await flights.CandidatesAsync(viewer, InventoryCategory.Event))
        {
            var i = c.Inv;
            if (Events.Parse(c.Stock.EventJson) is not { } ev) continue;
            var shows = new List<EventShowOfferDto>();
            foreach (var s in Events.Upcoming(ev).Take(20))
            {
                var taken = await market.EventTakenAsync(c.Stock.Id, s.Id);
                if (taken.Left == 0) { shows.Add(new EventShowOfferDto(s.Id, s.Start, s.GatesOpen, 0, null)); continue; }
                var from = hidden ? null : await c.Price(s.Start.Date, 1, null, new RateSelection("event", Event: new EventPick(s.Id, null, null)));
                shows.Add(new EventShowOfferDto(s.Id, s.Start, s.GatesOpen, taken.Left, from));
            }
            if (shows.Count == 0) continue;
            var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : i.BookingMode == BookingMode.Offline ? "Seller confirms" : i.BookingMode == BookingMode.RequestOnly ? "Request only" : "Request";
            list.Add(new EventOfferDto(i.Id, i.Title, ev.EventType, ev.Organiser, ev.VenueName, ev.City, ev.VenueKind, ev.Banner ?? Json.ParseList(i.ImagesJson).FirstOrDefault(),
                ev.Highlights ?? [], (ev.LineUp ?? []).Select(a => a.Name).Take(4).ToList(), shows, shows.Where(x => x.From != null).Select(x => x.From).Min(),
                shows.Sum(x => x.Left), Events.EarlyBird(ev), i.Currency, c.How, c.Instant, label, c.SellerName, c.SellerName != null ? c.SellerId : null, null,
                // Sports events (26 Nov 2026): the same filters as live Sports Events 365 events (sport, tournament, team, country).
                CatalogService.Attr(i, "sport"), CatalogService.Attr(i, "tournament"), CatalogService.Attr(i, "homeTeam"), CatalogService.Attr(i, "awayTeam"),
                CatalogService.Attr(i, "country") ?? CountryOf(ev.City)) with { CreditAvailable = c.Credit });
        }
        var sorted = list.OrderBy(o => o.Shows.Min(s => s.Start)).ToList();
        return new EventSearchResultDto(sorted, hidden, canBook, sorted.Count == 0 ? "No events on sale right now." : null);
    }
}
