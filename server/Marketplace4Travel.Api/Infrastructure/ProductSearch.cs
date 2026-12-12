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
    int? SellerId = null, TrustBadgesDto? Trust = null)
{
    /// <summary>The buyer's price type with this seller: Own, MyAgent, Handshake (null = open price). Shown as a symbol on the results.</summary>
    public string? Tier { get; init; }
}
public record ProductResultDto(string Key, InventoryCategory Category, string Title, string? Subtitle, string? Place, DateTime? Start, DateTime? End,
    List<ProductFactDto> Facts, Dictionary<string, string> Facets, string? Image, List<ProductOfferDto> Offers, int TotalLeft = 0, string Unit = "");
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
            // Dates: calendar dates are checked by the price; fixed departures must match; ranges must cover the whole stay.
            if (!c.Calendar)
            {
                if (SingleDate(c) ? c.Start!.Value.Date != date : (c.Start?.Date > date || (c.End != null && date.AddDays(perNight ? nights - 1 : 0) > c.End.Value.Date))) continue;
            }
            var unit = await c.Price(date, qty, i.IsPerNight ? nights : null, null);
            if (unit == null) continue;
            var rate = c.Calendar ? c.Stock.Rates.FirstOrDefault(x => x.Date == date) : null;
            var left = c.Calendar ? rate?.AvailableQuantity : c.Stock.AvailableQuantity;
            var capacity = c.Calendar ? rate?.TotalQuantity : c.Stock.TotalQuantity;
            var low = left != null && capacity != null && StockRules.IsLow(left.Value, capacity.Value, c.Stock.LowStockAlert);
            var unitName = i.Unit;
            var note = perNight ? $"per {unitName}, {nights} night{(nights > 1 ? "s" : "")}" : i.IsPerNight ? $"per {unitName}, {nights} day{(nights > 1 ? "s" : "")}" : $"per {unitName}";
            var label = c.Access == "own" ? "Your stock" : c.Instant ? "Online" : c.How == "Offline" || i.BookingMode == BookingMode.Offline ? "Seller confirms" : i.BookingMode == BookingMode.RequestOnly ? "Request only" : "Request";
            results.Add((KeyOf(i), i, new ProductOfferDto(i.Id, c.SellerName, hidden ? null : unit, hidden ? null : unit * qty, i.Currency, c.How, c.Instant, label,
                left, c.Credit, false, note, capacity, low, unitName, c.SellerName != null ? c.SellerId : null, null) with { Tier = c.Tier?.ToString() }));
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
            return new ProductResultDto(g.Key, inv.Category, title, subtitle, Show(PlacesOf(inv).FirstOrDefault()), inv.StartDate, inv.EndDate, facts, facets,
                images.FirstOrDefault(), offers, offers.Sum(o => o.Left ?? 0), inv.Unit);
        }).OrderBy(x => x.Offers[0].Price ?? decimal.MaxValue).ToList();
        return new ProductSearchResultDto(r.Category, grouped, hidden, canBook, nights, qty,
            grouped.Count == 0 ? "Nothing available for this search. Try another date or place." : null);
    }

    /// <summary>Rate-card cars: the price shown is the cheapest service, per vehicle.</summary>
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
