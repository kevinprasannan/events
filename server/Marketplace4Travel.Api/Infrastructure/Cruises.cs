using System.Globalization;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One day of the voyage: a port call (arrive / depart HH:mm) or a day at sea. Tips: short local advice shown on the port card.</summary>
public record CruiseDay(int Day, string Port, string? Country, string? Arrive, string? Depart, bool AtSea, string? Description, string? Image, List<string>? Tips);
/// <summary>A stateroom category (Interior, Ocean View, Balcony, Suite): size, decks, guests per cabin, photo and features.</summary>
public record CruiseCabin(string Id, string Name, string Kind, string? Description, int? SizeSqft, string? Decks, int MaxGuests, string? Image, List<string>? Features);
/// <summary>
/// A cabin category's fares on one sailing, the seller's own (Mine) prices per person: PerPerson for the 1st and 2nd guest (2 sharing),
/// Single = per person when travelling alone (empty = 2 × PerPerson), Third = 3rd / 4th adult, Child = 3rd / 4th child. Cabins = how many are for sale.
/// </summary>
public record CruiseFare(string CabinId, decimal? PerPerson, decimal? Single, decimal? Third, decimal? Child, int Cabins);
public record CruiseSailing(string Id, DateTime Date, List<CruiseFare> Fares, bool Closed = false);
/// <summary>Cancellation: from this many days before sailing, this % of the fare is charged.</summary>
public record CruiseCancelSlab(int DaysBefore, int ChargePercent);

/// <summary>
/// A cruise listing (owner: "a good one", like the cruise lines' itinerary pages; per person, 2 sharing, with 3rd / 4th guest prices).
/// The seller enters the ship, the day-by-day itinerary, the cabin categories and the sail dates with fares and cabins for sale.
/// Port charges and gratuities are per guest and pass through at cost (no markup); every buyer level applies to the fares.
/// </summary>
public record CruiseInfo(
    string? Line, string Ship, int Nights, string? Region, string? EmbarkPort,
    List<CruiseDay> Days, List<CruiseCabin> Cabins, List<CruiseSailing> Sailings,
    decimal PortCharges = 0, decimal Gratuities = 0,
    string? ShipImage = null, string? RouteMap = null,
    int? ShipYear = null, int? ShipRefit = null, int? Tonnage = null, int? Decks = null, int? GuestCapacity = null, int? Crew = null,
    List<string>? Highlights = null, List<string>? Dining = null, List<string>? Activities = null, List<string>? Included = null, List<string>? NotIncluded = null,
    decimal? DepositPercent = null, int? FinalPaymentDays = null, List<CruiseCancelSlab>? Cancellation = null,
    bool PassportRequired = true, string? VisaNote = null, int ChildMaxAge = 11, string? DressCode = null);

/// <summary>One cabin the buyer wants: category, adults and children (children up to ChildMaxAge).</summary>
public record CruiseRoom(string CabinId, int Adults, int Children);
/// <summary>What the buyer picked: the sail date and one entry per cabin (the booking quantity is the number of cabins).</summary>
public record CruisePick(string? SailingId, List<CruiseRoom> Rooms);

public record CruiseFareView(string CabinId, decimal? PerPerson, decimal? Single, decimal? Third, decimal? Child, int Cabins);
public record CruiseSailingView(string Id, DateTime Date, List<CruiseFareView> Fares, decimal? From);
/// <summary>Cabins left per sail date and category (pending and confirmed bookings hold them).</summary>
public record CruiseLeftDto(string SailingId, DateTime Date, Dictionary<string, int> Left);

public static class Cruises
{
    public static readonly string[] Kinds = ["Interior", "Ocean View", "Balcony", "Suite"];

    public static CruiseInfo? Parse(string? json) => string.IsNullOrWhiteSpace(json) ? null : Json.Deserialize<CruiseInfo>(json);
    public static string? Serialize(CruiseInfo? c) => c == null ? null : Json.Serialize(c);

    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    private static string? Clock(string? s) =>
        TimeSpan.TryParseExact(s?.Trim(), [@"hh\:mm", @"h\:mm"], CultureInfo.InvariantCulture, out var t) && t < TimeSpan.FromHours(24) ? t.ToString(@"hh\:mm") : null;
    private static List<string> L(List<string>? l, int n, int max) => (l ?? []).Select(x => C(x, max)).OfType<string>().Distinct().Take(n).ToList();
    private static string? Image(string? s)
    {
        var x = C(s, 500);
        return x != null && (x.StartsWith("/uploads/") || x.StartsWith("/demo/") || x.StartsWith("https://")) ? x : null;
    }
    private static int? Pos(int? n, int max) => n is > 0 ? Math.Min(n.Value, max) : null;

    /// <summary>Checks the cruise from the listing form. Returns null when there is no cruise.</summary>
    public static CruiseInfo? Normalize(CruiseInfo? c)
    {
        if (c == null) return null;
        var ship = C(c.Ship, 80) ?? throw new AppException("Enter the ship's name.");
        if (c.Nights is < 1 or > 60) throw new AppException("A cruise is 1 to 60 nights.");
        // Itinerary: day by day; a sea day needs no port.
        var days = (c.Days ?? []).Where(d => d.AtSea || !string.IsNullOrWhiteSpace(d.Port)).Take(61).Select(d =>
        {
            var port = d.AtSea ? C(d.Port, 80) ?? "At sea" : C(d.Port, 80)!;
            return new CruiseDay(Math.Clamp(d.Day, 1, 61), port, d.AtSea ? null : C(d.Country, 60), d.AtSea ? null : Clock(d.Arrive), d.AtSea ? null : Clock(d.Depart),
                d.AtSea, C(d.Description, 1000), Image(d.Image), L(d.Tips, 5, 200));
        }).OrderBy(d => d.Day).ToList();
        if (days.Count < 2) throw new AppException("Add the itinerary: at least the departure port and where the cruise ends.");
        // Cabin categories.
        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var cabins = (c.Cabins ?? []).Where(x => !string.IsNullOrWhiteSpace(x.Name)).Take(20).Select((x, k) =>
        {
            var id = C(x.Id, 8)?.ToUpperInvariant();
            if (id == null || !Regex.IsMatch(id, "^[A-Z0-9]+$") || ids.Contains(id)) { id = $"C{k + 1}"; while (ids.Contains(id)) id += "X"; }
            ids.Add(id);
            if (x.MaxGuests is < 1 or > 8) throw new AppException($"\"{x.Name}\": guests per cabin must be 1 to 8.");
            return new CruiseCabin(id, C(x.Name, 60)!, Kinds.Contains(x.Kind) ? x.Kind : "Interior", C(x.Description, 600), Pos(x.SizeSqft, 10000), C(x.Decks, 40),
                x.MaxGuests, Image(x.Image), L(x.Features, 10, 60));
        }).ToList();
        if (cabins.Count == 0) throw new AppException("Add at least one cabin category (e.g. Interior, Ocean View, Balcony, Suite).");
        // Sail dates with each category's fares and cabins for sale.
        var dates = new HashSet<DateTime>();
        var sailings = (c.Sailings ?? []).Take(60).Select((s, k) =>
        {
            var day = s.Date.Date;
            if (day.Year < 2000) throw new AppException("Every sailing needs a date.");
            if (!dates.Add(day)) throw new AppException($"The sailing on {day:dd MMM yyyy} appears twice.");
            var fares = (s.Fares ?? []).Where(f => cabins.Any(x => x.Id.Equals(f.CabinId, StringComparison.OrdinalIgnoreCase)) && f.PerPerson != null).Select(f =>
            {
                var cabin = cabins.First(x => x.Id.Equals(f.CabinId, StringComparison.OrdinalIgnoreCase));
                foreach (var p in new[] { f.PerPerson, f.Single, f.Third, f.Child })
                    if (p is <= 0) throw new AppException($"{day:dd MMM yyyy}, {cabin.Name}: prices must be above 0 (leave Single / 3rd / child empty to use the per-person price).");
                if (f.Cabins is < 0 or > 5000) throw new AppException($"{day:dd MMM yyyy}, {cabin.Name}: cabins for sale must be 0 to 5000.");
                return new CruiseFare(cabin.Id, Math.Round(f.PerPerson!.Value, 2), R(f.Single), R(f.Third), R(f.Child), f.Cabins);
            }).GroupBy(f => f.CabinId).Select(g => g.First()).ToList();
            return new CruiseSailing($"s{k + 1}", day, fares, s.Closed);
        }).OrderBy(s => s.Date).ToList();
        if (sailings.Count == 0) throw new AppException("Add at least one sail date with fares.");
        if (sailings.All(s => s.Fares.Count == 0)) throw new AppException("Enter the per-person price of at least one cabin category on a sail date.");
        if (c.PortCharges < 0 || c.Gratuities < 0) throw new AppException("Port charges and gratuities can't be negative.");
        if (c.DepositPercent is < 0 or > 100) throw new AppException("The deposit is 0 to 100%.");
        var slabs = (c.Cancellation ?? []).Where(x => x.DaysBefore >= 0 && x.ChargePercent is >= 0 and <= 100).OrderByDescending(x => x.DaysBefore).Take(8).ToList();
        return new CruiseInfo(C(c.Line, 60), ship, c.Nights, C(c.Region, 60), C(c.EmbarkPort, 80) ?? days[0].Port, days, cabins, sailings,
            Math.Round(c.PortCharges, 2), Math.Round(c.Gratuities, 2), Image(c.ShipImage), Image(c.RouteMap),
            c.ShipYear is >= 1950 and <= 2100 ? c.ShipYear : null, c.ShipRefit is >= 1950 and <= 2100 ? c.ShipRefit : null,
            Pos(c.Tonnage, 500000), Pos(c.Decks, 30), Pos(c.GuestCapacity, 10000), Pos(c.Crew, 5000),
            L(c.Highlights, 10, 150), L(c.Dining, 20, 100), L(c.Activities, 20, 100), L(c.Included, 20, 150), L(c.NotIncluded, 20, 150),
            c.DepositPercent is { } dp ? Math.Round(dp, 1) : null, c.FinalPaymentDays is >= 0 and <= 365 ? c.FinalPaymentDays : null, slabs,
            c.PassportRequired, C(c.VisaNote, 300), Math.Clamp(c.ChildMaxAge, 1, 17), C(c.DressCode, 150));
    }

    private static decimal? R(decimal? d) => d is { } v ? Math.Round(v, 2) : null;

    /// <summary>Sail dates still on sale (not closed, not in the past).</summary>
    public static IEnumerable<CruiseSailing> Upcoming(CruiseInfo c) => c.Sailings.Where(s => !s.Closed && s.Date.Date >= DateTime.UtcNow.Date);

    /// <summary>Cabins for sale on the dates still on sale: the listing's stock.</summary>
    public static int SellableCabins(CruiseInfo c) => Upcoming(c).Sum(s => s.Fares.Sum(f => f.Cabins));

    /// <summary>Cheapest cabin for 2 sharing (fares only), the listing's "from" price per cabin.</summary>
    public static decimal FromCabin(CruiseInfo c) =>
        (Upcoming(c).SelectMany(s => s.Fares).Where(f => f.Cabins > 0).Select(f => f.PerPerson ?? 0).DefaultIfEmpty(0).Min()) * 2;

    /// <summary>Per-guest charges that pass through at cost.</summary>
    public static decimal ChargesPerGuest(CruiseInfo c) => c.PortCharges + c.Gratuities;

    /// <summary>
    /// The seller's own fare for one cabin: 1st and 2nd guest at the per-person price (adults first), one guest alone pays Single
    /// (or 2 × per person), 3rd / 4th guests pay the 3rd-adult or child price.
    /// </summary>
    public static decimal CabinFare(CruiseFare f, int adults, int children)
    {
        var pp = f.PerPerson ?? 0;
        if (adults + children == 1) return f.Single ?? pp * 2;
        decimal total = 0;
        var guests = Enumerable.Repeat(false, adults).Concat(Enumerable.Repeat(true, children)).ToList(); // true = child
        for (var k = 0; k < guests.Count; k++)
            total += k < 2 ? pp : guests[k] ? f.Child ?? f.Third ?? pp : f.Third ?? pp;
        return total;
    }

    public static string CabinName(CruiseInfo c, string id) => c.Cabins.FirstOrDefault(x => x.Id == id)?.Name ?? id;

    /// <summary>The sailing the buyer means: by id, else by the travel date.</summary>
    public static CruiseSailing? FindSailing(CruiseInfo c, string? sailingId, DateTime? day) =>
        c.Sailings.FirstOrDefault(s => sailingId != null && s.Id == sailingId) ?? (day == null ? null : c.Sailings.FirstOrDefault(s => s.Date.Date == day.Value.Date));

    /// <summary>
    /// Checks the cabins picked against the sailing and the cabins already held. Returns each cabin's fare (seller's own) and guests, and a summary for the booking.
    /// </summary>
    public static (List<(decimal Fare, int Guests, string CabinId)> Rooms, string Summary) Check(CruiseInfo c, CruiseSailing s, CruisePick p, int quantity, IDictionary<string, int> left)
    {
        var rooms = p.Rooms ?? [];
        if (rooms.Count == 0) throw new AppException("Choose a cabin.");
        if (rooms.Count != quantity) throw new AppException($"{rooms.Count} cabin(s) chosen for a booking of {quantity}.");
        if (rooms.Count > 10) throw new AppException("Up to 10 cabins in one booking.");
        var result = new List<(decimal, int, string)>();
        var parts = new List<string>();
        foreach (var g in rooms.GroupBy(r => r.CabinId))
        {
            var cabin = c.Cabins.FirstOrDefault(x => x.Id == g.Key) ?? throw new AppException("A cabin category you chose is no longer offered.");
            var fare = s.Fares.FirstOrDefault(f => f.CabinId == cabin.Id) ?? throw new AppException($"{cabin.Name} is not sold on {s.Date:dd MMM yyyy}.");
            var have = left.TryGetValue(cabin.Id, out var n) ? n : 0;
            if (have < g.Count()) throw new AppException(have == 0 ? $"{cabin.Name} is sold out on {s.Date:dd MMM yyyy}. Please choose another cabin." : $"Only {have} {cabin.Name} cabin(s) left on {s.Date:dd MMM yyyy}.");
            foreach (var r in g)
            {
                if (r.Adults < 1) throw new AppException($"{cabin.Name}: every cabin needs at least one adult.");
                if (r.Children < 0 || r.Adults + r.Children > cabin.MaxGuests) throw new AppException($"{cabin.Name} takes up to {cabin.MaxGuests} guest(s).");
                result.Add((CabinFare(fare, r.Adults, r.Children), r.Adults + r.Children, cabin.Id));
                parts.Add($"{cabin.Name}: {r.Adults} adult(s){(r.Children > 0 ? $" + {r.Children} child(ren)" : "")}");
            }
        }
        var guests = result.Sum(x => x.Item2);
        var head = $"Sailing {s.Date:dd MMM yyyy} · {c.Ship} · {c.Nights} nights · {rooms.Count} cabin(s), {guests} guest(s)";
        var charges = ChargesPerGuest(c);
        var summary = string.Join(" · ", new[] { head }.Concat(parts).Append(charges > 0 ? $"Port charges & gratuities {charges:0.##} per guest included" : null).OfType<string>());
        return (result, summary.Length > 1000 ? summary[..1000] : summary);
    }

    /// <summary>The cruise for a viewer: fares at the viewer's level (null when hidden); charges at cost.</summary>
    public static object View(CruiseInfo c, Func<decimal, decimal>? viewerPrice)
    {
        decimal? P(decimal? v) => v == null || viewerPrice == null ? null : Math.Round(viewerPrice(v.Value), 2);
        var sailings = c.Sailings.Where(s => !s.Closed && s.Date.Date >= DateTime.UtcNow.Date).Select(s =>
        {
            var fares = s.Fares.Select(f => new CruiseFareView(f.CabinId, P(f.PerPerson), P(f.Single), P(f.Third), P(f.Child), f.Cabins)).ToList();
            return new CruiseSailingView(s.Id, s.Date, fares, fares.Where(f => f.Cabins > 0).Select(f => f.PerPerson).Min());
        }).ToList();
        return new
        {
            c.Line, c.Ship, c.Nights, c.Region, c.EmbarkPort, c.Days, c.Cabins, Sailings = sailings,
            c.PortCharges, c.Gratuities, c.ShipImage, c.RouteMap, c.ShipYear, c.ShipRefit, c.Tonnage, c.Decks, c.GuestCapacity, c.Crew,
            Highlights = c.Highlights ?? [], Dining = c.Dining ?? [], Activities = c.Activities ?? [], Included = c.Included ?? [], NotIncluded = c.NotIncluded ?? [],
            c.DepositPercent, c.FinalPaymentDays, Cancellation = c.Cancellation ?? [], c.PassportRequired, c.VisaNote, c.ChildMaxAge, c.DressCode,
            From = sailings.Select(s => s.From).Min(),
        };
    }
}
